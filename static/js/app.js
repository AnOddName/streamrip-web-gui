// static/js/app.js

let currentTab = 'active';
let currentSearchType = 'album';
let currentPage = 1;
let itemsPerPage = 10;
let totalResults = 0;
let allSearchResults = [];


const SERVICE_NAMES = { qobuz: 'Qobuz', tidal: 'Tidal', deezer: 'Deezer', soundcloud: 'SoundCloud' };

const SEARCH_QUALITIES = {
    qobuz: { 1: '320kbps MP3', 2: '16-bit FLAC', 3: '24-bit FLAC (96kHz)', 4: '24-bit FLAC (192kHz)' },
    tidal: { 0: 'Low (AAC)', 1: 'High (AAC)', 2: '16-bit FLAC', 3: 'Hi-res' },
    deezer: { 0: '128kbps MP3', 1: '320kbps MP3', 2: '16-bit FLAC' }
};
let preferredQuality = 3;

let eventSource = null;
let activeDownloads = new Map();
let downloadHistory = [];


function initializeSSE() {
    if (eventSource) {
        eventSource.close();
    }
    
    eventSource = new EventSource('/api/events');
    
    
    eventSource.onerror = function(error) {
        console.error('SSE error:', error);
        setTimeout(initializeSSE, 5000);
    };
    
    eventSource.onmessage = function(event) {
        const data = JSON.parse(event.data);
        handleSSEMessage(data);
    };
}

async function loadStatus() {
    try {
        const response = await fetch('/api/status');
        if (!response.ok) return;
        const data = await response.json();

        activeDownloads.clear();
        Object.entries(data.active || {}).forEach(([id, item]) => {
            activeDownloads.set(id, {
                id: id,
                metadata: item.metadata || {},
                status: item.status || 'downloading',
                progress: 0,
                output: [],
                startTime: item.started ? item.started * 1000 : Date.now()
            });
        });

        downloadHistory = (data.history || []).slice().reverse().map(item => ({
            id: item.id,
            metadata: item.metadata || {},
            status: item.status,
            output: item.output,
            error: item.error,
            completedAt: item.completed_at ? item.completed_at * 1000 : Date.now()
        }));

        if (currentTab === 'active') {
            renderActiveDownloads();
        } else if (currentTab === 'history') {
            renderDownloadHistory();
        }
    } catch (error) {
        console.error('Failed to load status:', error);
    }
}

function handleSSEMessage(data) {
    
    switch(data.type) {
        case 'connected':
            loadStatus();
            break;
        case 'download_started':
            handleDownloadStarted(data);
            break;
        case 'download_progress':
            handleDownloadProgress(data);
            break;
        case 'download_completed':
            handleDownloadCompleted(data);
            break;
        case 'download_error':
            handleDownloadError(data);
            break;
		case 'heartbeat':
			console.log('badump')
        default:
            console.log('Unknown SSE message type:', data.type);
    }
}

function errorLine(item) {
    return item.error ? `<div class="download-error">${escapeHtml(String(item.error))}</div>` : '';
}

function handleDownloadStarted(data) {
    activeDownloads.set(data.id, {
        id: data.id,
        metadata: data.metadata,
        status: 'downloading',
        progress: 0,
        output: [],
        startTime: Date.now()
    });
    
    if (currentTab === 'active') {
        renderActiveDownloads();
    }
}

function handleDownloadError(data) {
    const download = activeDownloads.get(data.id);
    if (download) {
        download.status = 'error';
        download.error = data.error;
        updateDownloadElement(data.id, download);
        
        setTimeout(() => {
            downloadHistory.unshift({
                ...download,
                completedAt: Date.now()
            });
            activeDownloads.delete(data.id);
            
            if (currentTab === 'active') {
                renderActiveDownloads();
            } else if (currentTab === 'history') {
                renderDownloadHistory();
            }
        }, 2000);
    }
}

function renderDownloadHistory() {
    const container = document.getElementById('downloadHistory');
    if (!container) return;
    
    if (downloadHistory.length === 0) {
        container.innerHTML = '<div class="empty-state">No download history</div>';
        return;
    }
    
    container.innerHTML = downloadHistory.map(item => {
        return `
        <div class="download-item ${item.status}">
            <div class="download-content">
                ${item.metadata?.album_art ? 
                    `<img src="${item.metadata.album_art}" class="download-album-art" onerror="this.style.display='none'">` : 
                    `<div class="download-album-art placeholder">♪</div>`
                }
                <div class="download-info">
                    <div class="download-title">${item.metadata?.title || 'Unknown'}</div>
                    <div class="download-artist">${item.metadata?.artist || 'Unknown Artist'}</div>
                    ${errorLine(item)}
                    <div class="download-meta">
                        <span class="status-badge ${item.status}">${item.status}</span>
                        ${item.metadata?.service ? 
                            `<span class="service-badge">${SERVICE_NAMES[item.metadata.service] || item.metadata.service}</span>` : ''}
                    </div>
                </div>
            </div>
        </div>
    `}).join('');
}


function handleDownloadProgress(data) {
    const download = activeDownloads.get(data.id);
    if (download) {
        download.latestOutput = data.output;
        download.allOutput = download.allOutput || [];
        download.allOutput.push(data.output);
    }
}

function handleDownloadCompleted(data) {
    const download = activeDownloads.get(data.id);
    if (download) {
        download.status = data.status;
        download.endTime = Date.now();
        download.error = data.error;
        download.output = data.output || download.allOutput?.join('\n') || 'No output captured';
        updateDownloadElement(data.id, download);
        
        setTimeout(() => {
            downloadHistory.unshift({
                ...download,
                completedAt: Date.now()
            });
            
            if (downloadHistory.length > 50) {
                downloadHistory.pop();
            }
            
            activeDownloads.delete(data.id);
            
            if (currentTab === 'active') {
                renderActiveDownloads();
            } else if (currentTab === 'history') {
                renderDownloadHistory();
            }
        }, 3000); //3 seconds in tab
    }
}


function updateDownloadElement(id, download) {
    const element = document.querySelector(`[data-download-id="${id}"]`);
    if (!element) {
        renderActiveDownloads();
        return;
    }
    
    const statusBadge = element.querySelector('.status-badge');
    if (statusBadge) {
        statusBadge.textContent = download.status;
        statusBadge.className = `status-badge ${download.status}`;
    }
    
    if (element.classList.contains('expanded')) {
        const outputEl = element.querySelector('.download-output');
        if (outputEl) {
            outputEl.textContent = download.output;
            outputEl.scrollTop = outputEl.scrollHeight;
        }
    }
}
function renderActiveDownloads() {
    const container = document.getElementById('activeDownloads');
    
    if (activeDownloads.size === 0) {
        container.innerHTML = '<div class="empty-state">No active downloads</div>';
        return;
    }
    
    container.innerHTML = Array.from(activeDownloads.values()).map(item => `
        <div class="download-item ${item.status}" data-download-id="${item.id}">
            <div class="download-content">
                ${item.metadata.album_art ? 
                    `<img src="${item.metadata.album_art}" class="download-album-art">` : 
                    `<div class="download-album-art placeholder">♪</div>`
                }
                <div class="download-info">
                    <div class="download-title">${item.metadata.title || 'Unknown'}</div>
                    <div class="download-artist">${item.metadata.artist || 'Unknown Artist'}</div>
                    ${errorLine(item)}
                    <div class="download-meta">
                        <span class="status-badge ${item.status}">${item.status}</span>
                        ${item.metadata.service ? 
                            `<span class="service-badge">${SERVICE_NAMES[item.metadata.service] || item.metadata.service}</span>` : ''}
                    </div>
                    ${item.output?.length ? `<a class="toggle-output" onclick="toggleOutput('${item.id}')">Show output</a>` : ''}
                </div>
                <div class="download-spinner"></div>
            </div>
            ${item.output?.length ? `
                <div class="download-output">${item.output}</div>
            ` : ''}
        </div>
    `).join('');
}


function toggleOutput(id) {
    const item = document.querySelector(`.download-item[data-download-id="${id}"]`);
    if (item) {
        item.classList.toggle('expanded');
        const toggleBtn = item.querySelector('.toggle-output');
        if (toggleBtn) {
            toggleBtn.textContent = item.classList.contains('expanded') ? 'Hide output' : 'Show output';
        }
    }
}


function switchTab(tab, element) {
    currentTab = tab;
    
    if (element && !element.classList.contains('search-header')) {
        document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
        element.classList.add('active');
    }
    
    document.querySelectorAll('.tab-content').forEach(t => t.classList.remove('active'));
    document.getElementById(tab + 'Tab').classList.add('active');
    
    if (tab === 'active') {
        renderActiveDownloads(); 
    } else if (tab === 'history') {
        renderDownloadHistory(); 
    } else if (tab === 'config') {
        loadConfig();
    } else if (tab === 'files') {
        loadFiles();
    }
}

async function startDownload() {
    const url = document.getElementById('urlInput').value.trim();
    const quality = document.getElementById('qualitySelect').value;
    
    if (!url) {
        alert('Please enter a URL');
        return;
    }
    
    const btn = document.getElementById('downloadBtn');
    btn.disabled = true;
    
    try {
        const response = await fetch('/api/download', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url, quality: parseInt(quality) })
        });
        
        const data = await response.json();
        
        if (response.ok) {
            document.getElementById('urlInput').value = '';
            document.querySelector('.tab').click();
        } else {
            alert(data.error || 'Failed to start download');
        }
    } catch (error) {
        alert('Error: ' + error.message);
    } finally {
        btn.disabled = false;
    }
}


async function loadConfig() {
    try {
        const response = await fetch('/api/config');
        const data = await response.json();
        document.getElementById('configEditor').value = data.config || '';
    } catch (error) {
        alert('Failed to load config: ' + error.message);
    }
}

async function saveConfig() {
    const config = document.getElementById('configEditor').value;
    
    try {
        const response = await fetch('/api/config', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ config })
        });
        
        if (response.ok) {
            alert('Config saved successfully');
        } else {
            const data = await response.json();
            alert('Failed to save config: ' + (data.error || 'Unknown error'));
        }
    } catch (error) {
        alert('Error: ' + error.message);
    }
}

async function loadFiles() {
    try {
        const response = await fetch('/api/browse');
        const files = await response.json();
        
        const container = document.getElementById('fileList');
        
        if (files.length === 0) {
            container.innerHTML = '<div class="empty-state">No files found</div>';
            return;
        }
        
        container.innerHTML = files.map(file => `
            <div class="file-item">
                <div class="file-name">${file.name}</div>
                <div class="file-meta">
                    ${(file.size / 1024 / 1024).toFixed(2)} MB • 
                    ${new Date(file.modified * 1000).toLocaleDateString()}
                </div>
            </div>
        `).join('');
    } catch (error) {
        alert('Failed to load files: ' + error.message);
    }
}

function updateSearchQuality(source) {
    const options = SEARCH_QUALITIES[source];
    document.getElementById('searchQualityField').hidden = !options;
    if (!options) return;
    
    const levels = Object.keys(options).map(Number);
    const select = document.getElementById('searchQuality');
    select.innerHTML = levels.map(level => `<option value="${level}">${options[level]}</option>`).join('');
    select.value = Math.max(levels[0], Math.min(levels[levels.length - 1], preferredQuality));
}

function setSearchType(type, element) {
    currentSearchType = type;
    document.querySelectorAll('.search-type-btn').forEach(btn => btn.classList.remove('active'));
    element.classList.add('active');
}

async function searchMusic() {
    const query = document.getElementById('searchInput').value.trim();
    const source = document.getElementById('searchSource').value;
    
    if (!query) {
        alert('Please enter a search query');
        return;
    }
    
    const resultsDiv = document.getElementById('searchResults');
    resultsDiv.innerHTML = `<div class="empty-state"><span class="search-spinner"></span>Searching ${SERVICE_NAMES[source]}</div>`;
    
    currentPage = 1;
    allSearchResults = [];
    totalResults = 0;
    updateSearchQuality(source);
    updatePaginationControls();
    
    try {
        const response = await fetch('/api/search', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ 
                query: query,
                type: currentSearchType,
                source: source
            })
        });
        
        const data = await response.json();
        
        // error handling new
        if (!response.ok) {
            const errorMsg = data.error || 'Search failed';
            let errorHtml = `<div class="error-state">
                <div class="error-title">Search error</div>
                <div class="error-message">${escapeHtml(errorMsg)}</div>`;
            
            if (data.debug_info) {
                errorHtml += `<div class="error-details">`;
                
                if (data.debug_info.return_code !== undefined) {
                    errorHtml += `<div class="error-detail-line">Return code: ${data.debug_info.return_code}</div>`;
                }
                
                if (data.debug_info.stdout_preview) {
                    errorHtml += `<details class="error-traceback">
                        <summary>Technical details</summary>
                        <pre>${escapeHtml(data.debug_info.stdout_preview)}</pre>
                    </details>`;
                }
                
                errorHtml += `</div>`;
            }
            
            errorHtml += `</div>`;
            resultsDiv.innerHTML = errorHtml;
            updatePaginationControls();
            return;
        }
        
        if (data.message) {
            resultsDiv.innerHTML = `<div class="empty-state">${data.message}</div>`;
            updatePaginationControls();
        } else if (data.results && data.results.length > 0) {
            allSearchResults = data.results;
            totalResults = data.results.length;
            displayCurrentPage();
        } else {
            resultsDiv.innerHTML = `<div class="empty-state">No results found on ${SERVICE_NAMES[source]}</div>`;
            updatePaginationControls();
        }
    } catch (error) {
        console.error('Search error:', error);
        resultsDiv.innerHTML = `<div class="error-state">
            <div class="error-title">Connection error</div>
            <div class="error-message">${escapeHtml(error.message)}</div>
        </div>`;
        updatePaginationControls();
    }
}

// Helper function to escape HTML
function escapeHtml(unsafe) {
    return unsafe
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

function displayCurrentPage() {
    const startIndex = (currentPage - 1) * itemsPerPage;
    const endIndex = Math.min(startIndex + itemsPerPage, totalResults);
    const pageResults = allSearchResults.slice(startIndex, endIndex);
    
    const resultsDiv = document.getElementById('searchResults');
    
    if (pageResults.length === 0) {
        resultsDiv.innerHTML = '<div class="empty-state">No results found</div>';
        return;
    }
    
    resultsDiv.innerHTML = pageResults.map((result, i) => `
        <div class="search-result-item" data-id="${result.id}" data-source="${result.service}" data-type="${result.type}">
            <div class="result-album-art placeholder" id="art-${result.id}">♪</div>
            <div class="result-info">
                ${result.title ? `<div class="result-title">${result.title}</div>` : ''}
                <div class="result-artist">${result.artist || result.desc}</div>
                ${result.id ? `<div class="result-meta"><span class="result-id">ID ${result.id.split('|')[0]}</span></div>` : ''}
            </div>
            ${result.id ? `
                <button class="result-download-btn" onclick="downloadResult(${startIndex + i}, this)">
                    Download
                </button>
            ` : `
                <button class="result-download-btn" disabled>
                    No link
                </button>
            `}
        </div>
    `).join('');
    
    updatePaginationControls();
    loadAlbumArtForVisibleItems();
}
function updatePaginationControls() {
    const totalPages = Math.max(1, Math.ceil(totalResults / itemsPerPage));
    document.getElementById('searchControls').hidden = totalResults === 0;
    document.getElementById('pageInfo').textContent = `Page ${currentPage} of ${totalPages}`;
    document.getElementById('resultsCount').textContent = `${totalResults} ${totalResults === 1 ? 'result' : 'results'}`;
    
    document.getElementById('prevPage').disabled = currentPage <= 1;
    document.getElementById('nextPage').disabled = currentPage >= totalPages;
}

function changePage(direction) {
    const totalPages = Math.ceil(totalResults / itemsPerPage);
    const newPage = currentPage + direction;
    
    if (newPage >= 1 && newPage <= totalPages) {
        currentPage = newPage;
        displayCurrentPage();
    }
}

document.getElementById('searchSource').addEventListener('change', function(e) {
    const source = e.target.value;
    const albumBtn = document.querySelector('.search-type-btn[onclick*="album"]');
    const artistBtn = document.querySelector('.search-type-btn[onclick*="artist"]');
    const trackBtn = document.querySelector('.search-type-btn[onclick*="track"]');
    
    if (source === 'soundcloud') {
        if (currentSearchType === 'album' || currentSearchType === 'artist') {
            trackBtn.click();
        }
        
        albumBtn.style.opacity = '0.3';
        albumBtn.style.pointerEvents = 'none';
        albumBtn.title = 'Not available on SoundCloud';
        
        artistBtn.style.opacity = '0.3';
        artistBtn.style.pointerEvents = 'none';
        artistBtn.title = 'Not available on SoundCloud';
    } else {
        albumBtn.style.opacity = '1';
        albumBtn.style.pointerEvents = 'auto';
        albumBtn.title = '';
        
        artistBtn.style.opacity = '1';
        artistBtn.style.pointerEvents = 'auto';
        artistBtn.title = '';
    }
});

async function loadAlbumArtForVisibleItems() {
    const visibleItems = document.querySelectorAll('.search-result-item');
    
    for (const item of visibleItems) {
        const itemId = item.dataset.id;
        const source = item.dataset.source;
        const type = item.dataset.type;
        
        if (!itemId) continue;
        
        try {
            const response = await fetch(`/api/album-art?source=${source}&type=${type}&id=${encodeURIComponent(itemId)}`);
            const data = await response.json();
            if (data.album_art) {
                const artElement = document.getElementById(`art-${itemId}`);
                if (artElement) {
                    artElement.classList.remove('placeholder');
                    artElement.innerHTML = `<img src="${data.album_art}" alt="Album art" onerror="this.parentElement.classList.add('placeholder'); this.parentElement.textContent='♪'">`;
                }
            }

            if (data.release_type || data.tracks_count || data.year) {
                const infoEl = item.querySelector('.result-info');
                if (infoEl) {
                    const existing = infoEl.querySelector('.result-extra-meta');
                    if (existing) existing.remove();

                    const parts = [];
                    if (data.release_type) parts.push(data.release_type === 'ep' ? 'EP' : data.release_type.charAt(0).toUpperCase() + data.release_type.slice(1));
                    if (data.year) parts.push(data.year);
                    if (data.tracks_count) parts.push(`${data.tracks_count} ${data.tracks_count === 1 ? 'track' : 'tracks'}`);


                    const meta = document.createElement('span');
                    meta.className = 'result-extra-meta';
                    meta.textContent = parts.join(' · ');
                    const resultId = infoEl.querySelector('.result-id');
                    if (resultId) {
                        resultId.before(meta);
                    } else {
                        infoEl.appendChild(meta); // fallback if no result-id exists
                    }
                }
            }

        } catch (error) {
            console.error('Error loading album art:', error);
        }
    }
}
async function downloadResult(index, button) {
    const result = allSearchResults[index];
    const quality = document.getElementById('searchQuality').value || preferredQuality;
    const artImg = button.closest('.search-result-item').querySelector('.result-album-art img');
    
    switchTab('active');
    
    try {
        const response = await fetch('/api/download-from-url', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ 
                url: result.url,
                id: result.id,
                type: result.type,
                service: result.service,
                title: result.title,
                artist: result.artist,
                album_art: artImg?.src || '',
                quality: parseInt(quality)
            })
        });
        
        const data = await response.json();
        
        if (!response.ok) {
            alert('Failed to start download: ' + (data.error || 'Unknown error'));
        }
        
    } catch (error) {
        alert('Error: ' + error.message);
    }
}


window.addEventListener('load', () => {
    initializeSSE();
});

window.addEventListener('beforeunload', () => {
    if (eventSource) {
        eventSource.close();
    }
});

document.addEventListener('DOMContentLoaded', () => {
    const urlInput = document.getElementById('urlInput');
    if (urlInput) {
        urlInput.addEventListener('keypress', (e) => {
            if (e.key === 'Enter') {
                startDownload();
            }
        });
    }
    
    const searchInput = document.getElementById('searchInput');
    if (searchInput) {
        searchInput.addEventListener('keypress', (e) => {
            if (e.key === 'Enter') {
                searchMusic();
            }
        });
    }
});
