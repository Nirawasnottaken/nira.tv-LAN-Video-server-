/**
 * NIRA.TV - ADMIN DASHBOARD CONTROLLER
 * Full management of Movies, Series, Seasons, File System, and Site Settings.
 */

let currentCatalog = null;
let currentStats = null;
let currentFsPath = '';
let uploadQueue = [];
let isUploading = false;

document.addEventListener('DOMContentLoaded', () => {
  initTabs();
  loadDashboardData();
  initFsExplorer();
  initDragDrop();
});

// ================= TABS INITIALIZATION =================
function initTabs() {
  const tabBtns = document.querySelectorAll('.admin-tab-btn');
  tabBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      tabBtns.forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.admin-tab-content').forEach(c => c.classList.remove('active'));

      btn.classList.add('active');
      const targetId = btn.getAttribute('data-tab');
      const targetContent = document.getElementById(targetId);
      if (targetContent) targetContent.classList.add('active');

      if (targetId === 'tab-filesystem' && !currentFsPath) {
        loadFsDirectory('');
      }
    });
  });

  // Filter and search listeners
  const searchInput = document.getElementById('adminMediaSearch');
  if (searchInput) searchInput.addEventListener('input', renderMediaTable);

  const typeFilter = document.getElementById('adminTypeFilter');
  if (typeFilter) typeFilter.addEventListener('change', renderMediaTable);

  const rescanBtn = document.getElementById('btnAdminRescan');
  if (rescanBtn) rescanBtn.addEventListener('click', triggerRescan);
}

// ================= LOAD DASHBOARD DATA =================
async function loadDashboardData() {
  try {
    const [libRes, statsRes] = await Promise.all([
      fetch('/api/library'),
      fetch('/api/admin/stats')
    ]);

    currentCatalog = await libRes.json();
    currentStats = await statsRes.json();

    updateStatsDisplay();
    renderMediaTable();
    renderSeriesGrid();
    populateSiteSettings();
  } catch (err) {
    console.error('Failed to load dashboard data:', err);
    showToast('❌ Failed to load library or stats: ' + err.message);
  }
}

function updateStatsDisplay() {
  if (!currentCatalog || !currentStats) return;

  document.getElementById('statMoviesCount').textContent = currentCatalog.movies_count || 0;
  document.getElementById('statSeriesCount').textContent = currentCatalog.series_count || 0;
  document.getElementById('statDiskFree').textContent = currentStats.disk_free || '0 GB';
  document.getElementById('statDiskTotal').textContent = `of ${currentStats.disk_total || '0 GB'} (${currentStats.disk_percent || 0}% used)`;

  const enginesEl = document.getElementById('statEngines');
  if (enginesEl) {
    const ffmpegOk = currentStats.ffmpeg_available;
    const vlcOk = currentStats.vlc_available;
    enginesEl.textContent = `${ffmpegOk ? 'FFmpeg 7.1' : 'No FFmpeg'} • ${vlcOk ? 'VLC Active' : 'No VLC'}`;
  }
}

// ================= TAB 1: MEDIA TABLE =================
function renderMediaTable() {
  const tbody = document.getElementById('adminMediaTableBody');
  if (!tbody || !currentCatalog) return;

  const query = (document.getElementById('adminMediaSearch')?.value || '').toLowerCase().trim();
  const filterType = document.getElementById('adminTypeFilter')?.value || 'all';

  let items = currentCatalog.all_videos || [];

  if (filterType === 'movies') {
    items = items.filter(v => !v.is_series);
  } else if (filterType === 'series') {
    items = items.filter(v => v.is_series);
  }

  if (query) {
    items = items.filter(v => 
      (v.title || '').toLowerCase().includes(query) ||
      (v.filename || '').toLowerCase().includes(query) ||
      (v.year || '').includes(query) ||
      (v.tags || []).some(t => t.toLowerCase().includes(query))
    );
  }

  if (items.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" class="loading-cell" style="color: #9ca3af;">No matching video files found.</td></tr>`;
    return;
  }

  tbody.innerHTML = items.map(v => {
    const isSeries = v.is_series;
    const typeBadge = isSeries
      ? `<span class="badge-tag badge-series">${v.series_title || 'Series'} (${v.episode_label || 'Ep'})</span>`
      : `<span class="badge-tag badge-movie">Movie</span>`;

    const isSpotlight = v.is_spotlight;
    const spotlightBtn = `
      <button class="spotlight-toggle-btn ${isSpotlight ? 'active' : ''}" onclick="toggleItemSpotlight('${v.id}', ${!isSpotlight})">
        ★ ${isSpotlight ? 'Featured' : 'Not Pinned'}
      </button>
    `;

    return `
      <tr data-id="${v.id}">
        <td>
          <img src="${v.poster_url}" class="table-poster-thumb" alt="${escapeHtml(v.title)}" loading="lazy">
        </td>
        <td>
          <div class="table-title-box">
            <span class="table-main-title">${escapeHtml(v.title)}</span>
            <span class="table-sub-filename" title="${escapeHtml(v.rel_path)}">${escapeHtml(v.filename)}</span>
          </div>
        </td>
        <td>${typeBadge}</td>
        <td>${v.year || '2024'}</td>
        <td><span class="badge-border">${v.quality || '1080p'}</span></td>
        <td>${spotlightBtn}</td>
        <td>
          <div class="table-actions">
            <button class="btn-icon-xs" onclick="openEditModal('${v.id}')" title="Rename & Edit Synopsis">
              <svg class="n-icon" style="width:13px;height:13px;"><use href="#n-edit"></use></svg> Edit
            </button>
            <a href="/watch/${v.id}" class="btn-icon-xs" target="_blank" title="Watch in Player">
              <svg class="n-icon" style="width:13px;height:13px;"><use href="#n-play"></use></svg> Play
            </a>
            <button class="btn-icon-xs" onclick="launchInVlc('${v.id}')" title="Play directly in VLC">
              ⚡ VLC
            </button>
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

// ================= EDIT MOVIE / EPISODE MODAL =================
function openEditModal(videoId) {
  if (!currentCatalog) return;
  const video = currentCatalog.all_videos.find(v => v.id === videoId);
  if (!video) return;

  document.getElementById('editVideoId').value = video.id;
  document.getElementById('editTitle').value = video.title || '';
  document.getElementById('editDescription').value = video.description || '';
  document.getElementById('editYear').value = video.year || '2024';
  document.getElementById('editQuality').value = video.quality || '1080p FHD';
  document.getElementById('editAudio').value = video.audio || '5.1 Surround';
  document.getElementById('editTags').value = (video.tags || []).join(', ');
  document.getElementById('editPosterUrl').value = video.poster_url || '';
  document.getElementById('editIsSpotlight').checked = !!video.is_spotlight;

  const isSeries = !!video.is_series;
  const isSeriesCheck = document.getElementById('editIsSeriesCheck');
  if (isSeriesCheck) {
    isSeriesCheck.checked = isSeries;
    toggleSeriesFields(isSeries);
  }

  document.getElementById('editSeriesTitle').value = video.series_title || '';
  document.getElementById('editSeasonNum').value = video.season || 1;
  document.getElementById('editEpisodeNum').value = video.episode || 1;

  document.getElementById('editMediaModal').style.display = 'flex';
}

function closeEditModal() {
  document.getElementById('editMediaModal').style.display = 'none';
}

function toggleSeriesFields(show) {
  const row = document.getElementById('seriesFieldsRow');
  if (row) row.style.display = show ? 'flex' : 'none';
}

async function saveMediaEdit(e) {
  e.preventDefault();
  const videoId = document.getElementById('editVideoId').value;
  if (!videoId) return;

  const tagsRaw = document.getElementById('editTags').value;
  const tagsList = tagsRaw.split(',').map(t => t.trim()).filter(Boolean);

  const isSeries = document.getElementById('editIsSeriesCheck').checked;

  const payload = {
    id: videoId,
    title: document.getElementById('editTitle').value.trim(),
    description: document.getElementById('editDescription').value.trim(),
    year: document.getElementById('editYear').value.trim(),
    quality: document.getElementById('editQuality').value.trim(),
    audio: document.getElementById('editAudio').value.trim(),
    tags: tagsList,
    poster_url: document.getElementById('editPosterUrl').value.trim(),
    is_spotlight: document.getElementById('editIsSpotlight').checked,
    is_series: isSeries,
    series_title: isSeries ? document.getElementById('editSeriesTitle').value.trim() : '',
    season: isSeries ? parseInt(document.getElementById('editSeasonNum').value) || 1 : null,
    episode: isSeries ? parseInt(document.getElementById('editEpisodeNum').value) || 1 : null
  };

  try {
    const res = await fetch('/api/admin/update_item', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const result = await res.json();
    if (result.success) {
      showToast('✅ Saved changes for ' + payload.title);
      closeEditModal();
      currentCatalog = result.catalog;
      renderMediaTable();
      renderSeriesGrid();
    } else {
      showToast('❌ ' + (result.error || 'Failed to update'));
    }
  } catch (err) {
    showToast('❌ Network error: ' + err.message);
  }
}

async function toggleItemSpotlight(videoId, isSpotlight) {
  try {
    const res = await fetch('/api/admin/update_item', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: videoId, is_spotlight: isSpotlight })
    });
    const result = await res.json();
    if (result.success) {
      currentCatalog = result.catalog;
      renderMediaTable();
      showToast(isSpotlight ? '★ Added to Hero Spotlight' : 'Removed from Spotlight');
    }
  } catch (err) {
    showToast('❌ Error: ' + err.message);
  }
}

// ================= TAB 2: SERIES & SEASONS =================
function renderSeriesGrid() {
  const grid = document.getElementById('adminSeriesGrid');
  if (!grid || !currentCatalog) return;

  const seriesList = currentCatalog.series || [];
  if (seriesList.length === 0) {
    grid.innerHTML = `<div style="grid-column: 1/-1; padding: 30px; text-align: center; color: #9ca3af;">No TV series or show collections found. Group videos into a series using the table or create a collection.</div>`;
    return;
  }

  grid.innerHTML = seriesList.map(s => {
    const seasonCount = Object.keys(s.seasons || {}).length;
    return `
      <div class="admin-series-card">
        <div class="series-card-top">
          <img src="${s.poster_url || '/api/poster/' + s.id}" class="series-card-poster" alt="${escapeHtml(s.title)}">
          <div class="series-card-info">
            <h3 class="series-card-title">${escapeHtml(s.title)}</h3>
            <span class="series-card-meta">${seasonCount} Season(s) • ${s.total_episodes} Total Episodes</span>
            <p class="series-card-desc">${escapeHtml(s.description || 'No series synopsis provided.')}</p>
          </div>
        </div>
        <div class="table-actions" style="margin-top: 8px;">
          <button class="btn btn-secondary btn-sm" onclick="openManageSeriesModal('${s.id}')">
            <svg class="n-icon" style="width:13px;height:13px;"><use href="#n-list"></use></svg> Manage Seasons & Episodes
          </button>
        </div>
      </div>
    `;
  }).join('');
}

function openManageSeriesModal(seriesId) {
  if (!currentCatalog) return;
  const series = currentCatalog.series.find(s => s.id === seriesId);
  if (!series) return;

  document.getElementById('manageSeriesId').value = series.id;
  document.getElementById('manageSeriesHeading').textContent = `Manage ${series.title}`;
  document.getElementById('manageSeriesTitle').value = series.title || '';
  document.getElementById('manageSeriesYear').value = series.year || '2024';
  document.getElementById('manageSeriesDesc').value = series.description || '';

  const container = document.getElementById('manageSeriesSeasonsContainer');
  const seasons = series.seasons || {};
  const seasonKeys = Object.keys(seasons).sort((a, b) => parseInt(a) - parseInt(b));

  if (seasonKeys.length === 0) {
    container.innerHTML = `<p style="color:#9ca3af;">No seasons detected for this series.</p>`;
  } else {
    container.innerHTML = seasonKeys.map(sNum => {
      const eps = seasons[sNum] || [];
      const epRows = eps.map(ep => `
        <div class="admin-ep-row">
          <div class="admin-ep-title">
            <strong style="color: #ff4d58;">${ep.episode_label || 'EP'}:</strong> ${escapeHtml(ep.title)}
            <span style="color:#6b7280; font-size:0.75rem;">(${ep.size || ''})</span>
          </div>
          <div class="admin-ep-actions">
            <button class="btn-icon-xs" onclick="changeEpSeason('${ep.id}', '${series.title}', ${parseInt(sNum) + 1})" title="Move to Next Season">
              +1 Season
            </button>
            <button class="btn-icon-xs" onclick="changeEpSeason('${ep.id}', '${series.title}', ${Math.max(1, parseInt(sNum) - 1)})" title="Move to Prev Season">
              -1 Season
            </button>
            <button class="btn-icon-xs btn-icon-danger" onclick="detachFromSeries('${ep.id}')" title="Detach into standalone movie">
              Detach
            </button>
          </div>
        </div>
      `).join('');

      return `
        <div class="admin-season-block">
          <div class="admin-season-header">Season ${sNum} (${eps.length} Episodes)</div>
          ${epRows}
        </div>
      `;
    }).join('');
  }

  document.getElementById('manageSeriesModal').style.display = 'flex';
}

function closeManageSeriesModal() {
  document.getElementById('manageSeriesModal').style.display = 'none';
}

async function saveSeriesMeta() {
  const seriesId = document.getElementById('manageSeriesId').value;
  const title = document.getElementById('manageSeriesTitle').value.trim();
  const year = document.getElementById('manageSeriesYear').value.trim();
  const desc = document.getElementById('manageSeriesDesc').value.trim();

  try {
    const res = await fetch('/api/admin/update_series', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: seriesId, title: title, year: year, description: desc })
    });
    const result = await res.json();
    if (result.success) {
      showToast('✅ Series metadata updated!');
      currentCatalog = result.catalog;
      renderSeriesGrid();
    }
  } catch (err) {
    showToast('❌ Error: ' + err.message);
  }
}

async function changeEpSeason(videoId, seriesTitle, targetSeason) {
  try {
    const res = await fetch('/api/admin/assign_series', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ video_id: videoId, series_title: seriesTitle, season: targetSeason })
    });
    const result = await res.json();
    if (result.success) {
      showToast(`✅ Moved to Season ${targetSeason}`);
      currentCatalog = result.catalog;
      renderSeriesGrid();
      openManageSeriesModal(document.getElementById('manageSeriesId').value);
    }
  } catch (err) {
    showToast('❌ Error: ' + err.message);
  }
}

async function detachFromSeries(videoId) {
  if (!confirm('Detach this episode back to a standalone movie?')) return;
  try {
    const res = await fetch('/api/admin/remove_from_series', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ video_id: videoId })
    });
    const result = await res.json();
    if (result.success) {
      showToast('✅ Converted to standalone movie');
      currentCatalog = result.catalog;
      renderSeriesGrid();
      renderMediaTable();
      openManageSeriesModal(document.getElementById('manageSeriesId').value);
    }
  } catch (err) {
    showToast('❌ Error: ' + err.message);
  }
}

// ================= TAB 3: FILE SYSTEM EXPLORER =================
function initFsExplorer() {
  const uploadBtn = document.getElementById('btnOpenUploadModal');
  if (uploadBtn) uploadBtn.onclick = () => {
    document.getElementById('uploadTargetFolder').value = currentFsPath;
    document.getElementById('uploadModal').style.display = 'flex';
  };

  const downloadBtn = document.getElementById('btnOpenDownloadModal');
  if (downloadBtn) downloadBtn.onclick = () => {
    document.getElementById('dlTargetFolder').value = currentFsPath;
    document.getElementById('downloadModal').style.display = 'flex';
  };

  const newFolderBtn = document.getElementById('btnNewFolderModal');
  if (newFolderBtn) newFolderBtn.onclick = async () => {
    const name = prompt('Enter new folder name (e.g. Inception (2010) or Season 1):');
    if (!name || !name.trim()) return;
    try {
      const res = await fetch('/api/fs/mkdir', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ parent: currentFsPath, name: name.trim() })
      });
      const data = await res.json();
      if (data.success) {
        showToast('📁 Folder created: ' + name);
        loadFsDirectory(currentFsPath);
      } else {
        showToast('❌ ' + data.error);
      }
    } catch (e) {
      showToast('❌ Error: ' + e.message);
    }
  };
}

async function loadFsDirectory(path = '') {
  currentFsPath = path;
  updateFsBreadcrumbs(path);

  const tbody = document.getElementById('fsTableBody');
  if (!tbody) return;
  tbody.innerHTML = `<tr><td colspan="4" class="loading-cell">Loading files in ${path || 'root'}...</td></tr>`;

  try {
    const res = await fetch(`/api/fs/list?path=${encodeURIComponent(path)}`);
    const data = await res.json();
    if (data.error) {
      tbody.innerHTML = `<tr><td colspan="4" class="loading-cell" style="color: #ff4d58;">${data.error}</td></tr>`;
      return;
    }

    const items = data.items || [];
    if (items.length === 0) {
      tbody.innerHTML = `<tr><td colspan="4" class="loading-cell" style="color: #9ca3af;">Folder is empty.</td></tr>`;
      return;
    }

    tbody.innerHTML = items.map(item => {
      const isDir = item.is_dir;
      const icon = isDir ? '📁' : '🎬';
      const nameCol = isDir 
        ? `<span class="fs-folder-name" onclick="loadFsDirectory('${escapeHtml(item.rel_path)}')">${icon} ${escapeHtml(item.name)}</span>`
        : `<span class="fs-file-name">${icon} ${escapeHtml(item.name)}</span>`;

      const typeCol = isDir ? 'Folder' : (item.ext.toUpperCase() || 'File');

      return `
        <tr>
          <td>${nameCol}</td>
          <td><span class="badge-border">${typeCol}</span></td>
          <td>${item.size || '-'}</td>
          <td>
            <div class="table-actions">
              <button class="btn-icon-xs" onclick="promptRename('${escapeHtml(item.rel_path)}', '${escapeHtml(item.name)}')">Rename</button>
              <button class="btn-icon-xs btn-icon-danger" onclick="deleteFsItem('${escapeHtml(item.rel_path)}')">Delete</button>
              ${!isDir ? `<button class="btn-icon-xs" onclick="autoOrganizeFile('${escapeHtml(item.rel_path)}')">Auto-Folder</button>` : ''}
            </div>
          </td>
        </tr>
      `;
    }).join('');
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="4" class="loading-cell" style="color: #ff4d58;">Failed to load files: ${err.message}</td></tr>`;
  }
}

function updateFsBreadcrumbs(path) {
  const bc = document.getElementById('fsBreadcrumbs');
  if (!bc) return;

  if (!path) {
    bc.innerHTML = `<span class="crumb" onclick="loadFsDirectory('')">📁 Media Storage</span>`;
    return;
  }

  const parts = path.split('/').filter(Boolean);
  let accumulated = '';
  let html = `<span class="crumb" onclick="loadFsDirectory('')">📁 Media Storage</span>`;

  parts.forEach((p, idx) => {
    accumulated = accumulated ? `${accumulated}/${p}` : p;
    html += ` <span class="crumb-sep">/</span> <span class="crumb" onclick="loadFsDirectory('${escapeHtml(accumulated)}')">${escapeHtml(p)}</span>`;
  });

  bc.innerHTML = html;
}

async function promptRename(oldPath, oldName) {
  const newName = prompt('Enter new name:', oldName);
  if (!newName || newName === oldName) return;

  try {
    const res = await fetch('/api/fs/rename', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ old_path: oldPath, new_name: newName.trim() })
    });
    const data = await res.json();
    if (data.success) {
      showToast('✅ Renamed successfully!');
      loadFsDirectory(currentFsPath);
    } else {
      showToast('❌ ' + data.error);
    }
  } catch (err) {
    showToast('❌ ' + err.message);
  }
}

async function deleteFsItem(itemPath) {
  if (!confirm(`Are you sure you want to permanently delete:\n${itemPath}?`)) return;

  try {
    const res = await fetch('/api/fs/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: itemPath })
    });
    const data = await res.json();
    if (data.success) {
      showToast('🗑️ Deleted item');
      loadFsDirectory(currentFsPath);
    } else {
      showToast('❌ ' + data.error);
    }
  } catch (err) {
    showToast('❌ ' + err.message);
  }
}

async function autoOrganizeFile(filePath) {
  try {
    const res = await fetch('/api/fs/auto_organize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ file_path: filePath })
    });
    const data = await res.json();
    if (data.success) {
      showToast('✨ Auto-organized into: ' + data.new_path);
      loadFsDirectory(currentFsPath);
    } else {
      showToast('❌ ' + data.error);
    }
  } catch (err) {
    showToast('❌ ' + err.message);
  }
}

// ================= CHUNKED MULTI-GB FILE UPLOAD =================
function initDragDrop() {
  const dropZone = document.getElementById('uploadDropZone');
  if (!dropZone) return;

  ['dragenter', 'dragover'].forEach(eventName => {
    dropZone.addEventListener(eventName, (e) => {
      e.preventDefault();
      dropZone.classList.add('dragover');
    });
  });

  ['dragleave', 'drop'].forEach(eventName => {
    dropZone.addEventListener(eventName, (e) => {
      e.preventDefault();
      dropZone.classList.remove('dragover');
    });
  });

  dropZone.addEventListener('drop', (e) => {
    handleFileSelect(e.dataTransfer.files);
  });
}

function handleFileSelect(files) {
  if (!files || files.length === 0) return;
  uploadQueue = Array.from(files);

  const listEl = document.getElementById('uploadProgressList');
  listEl.innerHTML = uploadQueue.map((f, i) => `
    <div class="upload-file-item" id="uploadItem_${i}">
      <div class="upload-file-header">
        <span class="upload-file-name">🎬 ${escapeHtml(f.name)} (${formatBytes(f.size)})</span>
        <span class="upload-file-pct" id="uploadPct_${i}">Pending</span>
      </div>
      <div class="progress-track">
        <div class="progress-bar-fill" id="uploadBar_${i}"></div>
      </div>
    </div>
  `).join('');

  document.getElementById('btnStartUpload').disabled = false;
}

async function startUploadQueue() {
  if (isUploading || uploadQueue.length === 0) return;
  isUploading = true;
  document.getElementById('btnStartUpload').disabled = true;

  const targetDir = document.getElementById('uploadTargetFolder').value.trim();

  for (let i = 0; i < uploadQueue.length; i++) {
    const file = uploadQueue[i];
    await uploadLargeFile(file, targetDir, i);
  }

  isUploading = false;
  showToast('🎉 All movie uploads completed!');
  loadFsDirectory(currentFsPath);
  loadDashboardData();
}

async function uploadLargeFile(file, targetDir, fileIndex) {
  const CHUNK_SIZE = 2 * 1024 * 1024; // 2MB fast chunks
  const totalChunks = Math.ceil(file.size / CHUNK_SIZE);
  const pctEl = document.getElementById(`uploadPct_${fileIndex}`);
  const barEl = document.getElementById(`uploadBar_${fileIndex}`);

  for (let c = 0; c < totalChunks; c++) {
    const start = c * CHUNK_SIZE;
    const end = Math.min(file.size, start + CHUNK_SIZE);
    const chunk = file.slice(start, end);

    const formData = new FormData();
    formData.append('file', chunk);
    formData.append('filename', file.name);
    formData.append('target_dir', targetDir);
    formData.append('chunk_index', c);
    formData.append('total_chunks', totalChunks);

    try {
      const res = await fetch('/api/fs/upload', {
        method: 'POST',
        body: formData
      });
      const data = await res.json();
      if (!data.success) {
        if (pctEl) pctEl.textContent = 'Failed: ' + (data.error || '');
        return;
      }

      const progress = Math.round(((c + 1) / totalChunks) * 100);
      if (pctEl) pctEl.textContent = `${progress}%`;
      if (barEl) barEl.style.width = `${progress}%`;
    } catch (err) {
      if (pctEl) pctEl.textContent = 'Network Error';
      return;
    }
  }

  if (pctEl) pctEl.textContent = '✅ Completed';
}

function closeUploadModal() {
  document.getElementById('uploadModal').style.display = 'none';
}

// ================= WEB URL DOWNLOADER =================
async function startUrlDownload(e) {
  e.preventDefault();
  const url = document.getElementById('dlUrl').value.trim();
  const filename = document.getElementById('dlFilename').value.trim();
  const targetDir = document.getElementById('dlTargetFolder').value.trim();

  try {
    const res = await fetch('/api/fs/download_url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, filename, target_dir: targetDir })
    });
    const data = await res.json();
    if (data.success) {
      showToast('🚀 Download started in background!');
      closeDownloadModal();
      pollDownloads();
    } else {
      showToast('❌ ' + data.error);
    }
  } catch (err) {
    showToast('❌ ' + err.message);
  }
}

function closeDownloadModal() {
  document.getElementById('downloadModal').style.display = 'none';
}

async function pollDownloads() {
  try {
    const res = await fetch('/api/fs/download_status');
    const data = await res.json();
    const active = (data.downloads || []).filter(d => d.status === 'downloading' || d.status === 'starting');
    if (active.length > 0) {
      showToast(`📥 Downloading: ${active[0].filename} (${active[0].progress || 0}%)`);
      setTimeout(pollDownloads, 3000);
    } else {
      loadFsDirectory(currentFsPath);
      loadDashboardData();
    }
  } catch (e) {}
}

// ================= TAB 4: SITE SETTINGS =================
function populateSiteSettings() {
  if (!currentCatalog || !currentCatalog.site_settings) return;
  const s = currentCatalog.site_settings;

  document.getElementById('inputSiteTitle').value = s.site_title || 'NIRA.TV';
  document.getElementById('inputSiteTagline').value = s.site_tagline || '';
  document.getElementById('inputSiteDescription').value = s.site_description || '';
  document.getElementById('inputAdminPin').value = s.admin_pin || '1234';
  document.getElementById('inputTargetDir').value = currentCatalog.target_dir || '';
}

async function saveSiteSettings(e) {
  e.preventDefault();
  const title = document.getElementById('inputSiteTitle').value.trim();
  const tagline = document.getElementById('inputSiteTagline').value.trim();
  const desc = document.getElementById('inputSiteDescription').value.trim();
  const pin = document.getElementById('inputAdminPin').value.trim();
  const targetDir = document.getElementById('inputTargetDir').value.trim();

  try {
    // 1. Save metadata site settings
    const res = await fetch('/api/admin/update_site', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        site_title: title,
        site_tagline: tagline,
        site_description: desc,
        admin_pin: pin
      })
    });

    // 2. If folder changed, update folder
    if (targetDir && targetDir !== currentCatalog.target_dir) {
      await fetch('/api/set_folder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folder: targetDir })
      });
    }

    showToast('✅ Site settings saved successfully!');
    loadDashboardData();
  } catch (err) {
    showToast('❌ Error: ' + err.message);
  }
}

// ================= UTILITIES & HELPERS =================
async function triggerRescan() {
  showToast('🔄 Rescanning media files...');
  try {
    const res = await fetch('/api/rescan', { method: 'POST' });
    const data = await res.json();
    if (data.success) {
      currentCatalog = data.catalog;
      updateStatsDisplay();
      renderMediaTable();
      renderSeriesGrid();
      showToast(`✅ Rescan complete: ${currentCatalog.total_count} videos indexed!`);
    }
  } catch (e) {
    showToast('❌ Rescan failed: ' + e.message);
  }
}

async function launchInVlc(videoId) {
  showToast('⚡ Launching in desktop VLC...');
  try {
    const res = await fetch(`/api/vlc_launch/${videoId}`, { method: 'POST' });
    const data = await res.json();
    if (data.success) {
      showToast(data.message);
    } else {
      // Fallback: download .m3u playlist file
      window.location.href = `/api/vlc/${videoId}`;
    }
  } catch (e) {
    window.location.href = `/api/vlc/${videoId}`;
  }
}

function showToast(msg) {
  const container = document.getElementById('toastContainer');
  if (!container) return;
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = msg;
  container.appendChild(t);
  setTimeout(() => t.classList.add('show'), 10);
  setTimeout(() => {
    t.classList.remove('show');
    setTimeout(() => t.remove(), 300);
  }, 3500);
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatBytes(bytes) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (bytes >= 1024 && i < units.length - 1) {
    bytes /= 1024;
    i++;
  }
  return `${bytes.toFixed(1)} ${units[i]}`;
}
