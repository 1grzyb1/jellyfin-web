import confirm from '../confirm/confirm';
import toast from '../toast/toast';

import '../../elements/emby-button/emby-button';
import '../../elements/emby-input/emby-input';

import './torrentsearch.scss';

// Torrent search on the home tab. The server (TorrentSearchController) only forwards to torrent-app
// on the server machine, which downloads into the "Filmy" / "Seriale" libraries.

const KINDS = [
    { id: 'movie', name: 'Filmy', placeholder: 'Tytuł filmu' },
    { id: 'series', name: 'Seriale', placeholder: 'Tytuł serialu, np. Dark S01' }
];
const POLL_MS = 3000;

function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

function button(label, className, onClick) {
    const b = el('button', 'emby-button ' + className);
    b.type = 'button';
    b.setAttribute('is', 'emby-button');
    b.appendChild(el('span', '', label));
    b.addEventListener('click', onClick);
    return b;
}

function bytes(n) {
    if (!n) return '0 B';
    const units = ['B', 'kB', 'MB', 'GB', 'TB'];
    const i = Math.min(Math.floor(Math.log(n) / Math.log(1000)), units.length - 1);
    return (n / Math.pow(1000, i)).toFixed(i ? 1 : 0) + ' ' + units[i];
}

// ApiClient rejects with the fetch Response; the endpoints answer {error}
function errorText(response) {
    return Promise.resolve(response?.json ? response.json() : null)
        .catch(() => null)
        .then(body => body?.error || (response?.status ? 'HTTP ' + response.status : 'brak połączenia'));
}

function downloadState(d) {
    if (d.status === 'done') return 'gotowe - zaraz pojawi się w bibliotece';
    if (d.status === 'error') return 'błąd: ' + d.error;
    if (d.status === 'metadata') return 'szukam peerów…';
    return Math.round(d.progress * 100) + '% · ' + bytes(d.downloadSpeed) + '/s · ' + d.numPeers + ' peerów';
}

class TorrentSearch {
    constructor(elem, apiClient) {
        this.elem = elem;
        this.apiClient = apiClient;
        this.kind = KINDS[0];
        this.canDownload = false;
        this.timer = null;
        this.render();
    }

    render() {
        const elem = this.elem;
        elem.innerHTML = `
            <div class="sectionTitleContainer sectionTitleContainer-cards padded-left">
                <h2 class="sectionTitle sectionTitle-cards">Pobierz z torrentów</h2>
            </div>
            <form class="torrentSearch-form padded-left padded-right">
                <div class="torrentSearch-kinds"></div>
                <div class="inputContainer torrentSearch-query">
                    <input type="search" is="emby-input" autocomplete="off" />
                </div>
                <button is="emby-button" type="submit" class="raised button-submit emby-button"><span>Szukaj</span></button>
            </form>
            <div class="torrentSearch-message fieldDescription padded-left padded-right"></div>
            <div class="torrentSearch-results padded-left padded-right"></div>
            <div class="torrentSearch-downloads padded-left padded-right"></div>`;

        this.input = elem.querySelector('input');
        this.message = elem.querySelector('.torrentSearch-message');
        this.results = elem.querySelector('.torrentSearch-results');
        this.downloads = elem.querySelector('.torrentSearch-downloads');

        const kinds = elem.querySelector('.torrentSearch-kinds');
        for (const kind of KINDS) {
            kinds.appendChild(button(kind.name, 'raised torrentSearch-kind', () => this.setKind(kind)));
        }
        this.setKind(this.kind);

        elem.querySelector('form').addEventListener('submit', e => {
            e.preventDefault();
            this.search();
            return false;
        });
    }

    setKind(kind) {
        this.kind = kind;
        this.input.setAttribute('placeholder', kind.placeholder);
        this.elem.querySelectorAll('.torrentSearch-kind').forEach((b, i) => {
            b.classList.toggle('button-submit', KINDS[i] === kind);
        });
        if (this.results.childElementCount) this.search();
    }

    url(path, params) {
        return this.apiClient.getUrl('TorrentSearch/' + path, params);
    }

    search() {
        const query = this.input.value.trim();
        if (!query) return;
        const kind = this.kind;
        this.message.textContent = 'Szukam…';
        this.results.innerHTML = '';
        this.apiClient.getJSON(this.url('Search', { query, kind: kind.id, limit: 30 })).then(results => {
            if (kind !== this.kind) return;
            this.message.textContent = results.length ? '' : 'Nic nie znaleziono.';
            this.renderResults(results);
        }, err => {
            errorText(err).then(t => {
                this.message.textContent = 'Błąd wyszukiwania: ' + t;
            });
        });
    }

    renderResults(results) {
        const kind = this.kind;
        this.results.innerHTML = '';
        for (const r of results) {
            const row = el('div', 'torrentSearch-row');
            const info = el('div', 'torrentSearch-title');
            info.appendChild(el('div', '', r.title));
            info.appendChild(el('div', 'torrentSearch-meta', [r.size, r.seeds + ' seedów', r.provider].filter(Boolean).join(' · ')));
            row.appendChild(info);
            if (this.canDownload) {
                row.appendChild(button('Pobierz', 'raised', e => this.download(r, kind, e.currentTarget)));
            }
            this.results.appendChild(row);
        }
    }

    download(result, kind, b) {
        b.disabled = true;
        this.apiClient.ajax({ type: 'POST', url: this.url('Download/' + encodeURIComponent(result.id), { kind: kind.id }), dataType: 'json' })
            .then(() => {
                b.querySelector('span').textContent = 'Dodano';
                toast('Pobieranie rozpoczęte: ' + result.title);
                this.refreshDownloads();
            }, err => {
                b.disabled = false;
                errorText(err).then(t => toast('Nie udało się dodać: ' + t));
            });
    }

    renderDownloads(list) {
        this.downloads.innerHTML = '';
        if (!list.length) return;
        this.downloads.appendChild(el('h3', 'torrentSearch-heading', 'Pobierane'));
        for (const d of list) {
            const row = el('div', 'torrentSearch-row');
            const info = el('div', 'torrentSearch-title');
            info.appendChild(el('div', '', (d.kind === 'series' ? '[serial] ' : '') + d.name));
            info.appendChild(el('div', 'torrentSearch-meta', downloadState(d) + (d.length ? ' · ' + bytes(d.length) : '')));
            const bar = el('div', 'torrentSearch-bar');
            const fill = el('div');
            fill.style.width = Math.round((d.progress || 0) * 100) + '%';
            bar.appendChild(fill);
            info.appendChild(bar);
            row.appendChild(info);
            if (this.canDownload && d.status !== 'done') {
                row.appendChild(button('Anuluj', 'raised', () => this.cancel(d)));
            }
            this.downloads.appendChild(row);
        }
    }

    cancel(d) {
        confirm({ text: 'Przerwać pobieranie „' + d.name + '” i usunąć pobrane części?', confirmText: 'Przerwij', primary: 'delete' })
            .then(() => this.apiClient.ajax({ type: 'DELETE', url: this.url('Downloads/' + d.infoHash, { deleteFiles: true }) }))
            .then(() => this.refreshDownloads(), err => {
                if (err) errorText(err).then(t => toast('Nie udało się anulować: ' + t));
            });
    }

    refreshDownloads() {
        return this.apiClient.getJSON(this.url('Downloads'))
            .then(list => this.renderDownloads(list))
            // keep the last list while the agent is briefly unreachable
            .catch(err => console.warn('[TorrentSearch] downloads', err?.status || err));
    }

    resume() {
        // A stock server (or a user without access) answers 404/401 - the section stays hidden then.
        this.apiClient.getJSON(this.url('Capabilities')).then(c => {
            this.canDownload = c.canDownload;
            this.elem.classList.remove('hide');
            this.refreshDownloads();
            clearInterval(this.timer);
            this.timer = setInterval(() => this.refreshDownloads(), POLL_MS);
        }, () => this.elem.classList.add('hide'));
    }

    pause() {
        clearInterval(this.timer);
        this.timer = null;
    }

    destroy() {
        this.pause();
        this.elem = null;
        this.apiClient = null;
    }
}

export default TorrentSearch;
