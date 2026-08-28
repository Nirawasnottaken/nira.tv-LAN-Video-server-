/**
 * NIRA.TV - APPLICATION CONTROLLER
 * Handles Movie Spotlight Carousel, TV Series & Episode Hub,
 * Movies Rows, Real-time Search, and LAN Synchronization.
 */

// Global State
let mediaCatalog = {
  spotlights: [],
  movies: [],
  series: [],
  all_videos: [],
  target_dir: './media'
};

let serverInfo = {
  lan_ip: '127.0.0.1',
  port: 5000,
  lan_url: 'http://127.0.0.1:5000'
};

let myList = JSON.parse(localStorage.getItem('nira_my_list') || '[]');
let currentSpotlightIdx = 0;
let spotlightInterval = null;
let currentActiveFilter = 'all';

document.addEventListener('DOMContentLoaded', () => {
  initNavbarScroll();
  initSearch();
  initNavLinks();
  initModals();
  initSpotlightControls();
  fetchServerInfo();
  loadLibrary();
  updateMyListBadge();
});

/* ================= API CALLS ================= */
async function fetchServerInfo() {
  try {
    const res = await fetch('/api/info');
    if (res.ok) {
      serverInfo = await res.json();
      updateLanUI();
    }
  } catch (e) {
    console.warn('Could not fetch server info:', e);
  }
}

async function loadLibrary(showFeedback = false) {
  const loader = document.getElementById('libraryLoader');
  if (loader) loader.style.display = 'flex';

  try {
    const res = await fetch('/api/library');
    if (!res.ok) throw new Error('Library fetch failed');
    mediaCatalog = await res.json();
    window.mediaCatalog = mediaCatalog;

    if (mediaCatalog.server_info) {
      serverInfo = mediaCatalog.server_info;
      updateLanUI();
    }

    renderUI();
    renderTagFilterBar();

    if (showFeedback) {
      showToast(`✨ Library refreshed (${mediaCatalog.total_count || 0} videos)`);
    }
  } catch (e) {
    console.error('Error loading library:', e);
    showToast('❌ Failed to load library');
  } finally {
    if (loader) loader.style.display = 'none';
  }
}

async function triggerRescan() {
  const icon = document.getElementById('rescanIcon');
  if (icon) icon.classList.add('spin-anim');

  try {
    const res = await fetch('/api/rescan', { method: 'POST' });
    const data = await res.json();
    if (data.success) {
      mediaCatalog = data.catalog;
      window.mediaCatalog = mediaCatalog;
      renderUI();
      renderTagFilterBar();
      showToast(`🎬 Scanned ${mediaCatalog.total_count} videos!`);
    }
  } catch (e) {
    showToast('Rescan failed');
  } finally {
    if (icon) icon.classList.remove('spin-anim');
  }
}

async function saveFolderPath() {
  const input = document.getElementById('folderPathInput');
  const newPath = input.value.trim();
  if (!newPath) {
    showToast('Please enter a valid folder path');
    return;
  }

  const btn = document.getElementById('saveFolderBtn');
  btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Scanning...';
  btn.disabled = true;

  try {
    const res = await fetch('/api/set_folder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ folder: newPath })
    });
    const data = await res.json();
    if (data.success) {
      mediaCatalog = data.catalog;
      window.mediaCatalog = mediaCatalog;
      renderUI();
      renderTagFilterBar();
      closeFolderModal();
      showToast('Media folder updated successfully!');
    } else {
      showToast(`Error: ${data.error || 'Failed to update folder'}`);
    }
  } catch (e) {
    showToast('Error updating folder');
  } finally {
    btn.innerHTML = '<i class="fas fa-save"></i> Save & Rescan';
    btn.disabled = false;
  }
}

/* ================= UI RENDERING ================= */
function renderUI() {
  const hasVideos = mediaCatalog.all_videos && mediaCatalog.all_videos.length > 0;
  const emptyState = document.getElementById('emptyState');
  const contentRows = document.getElementById('contentRows');
  const spotlightSection = document.getElementById('spotlightSection');

  if (!hasVideos) {
    emptyState.style.display = 'block';
    contentRows.style.display = 'none';
    spotlightSection.style.display = 'none';
    document.getElementById('emptyStatePath').textContent = `Folder: ${mediaCatalog.target_dir}`;
    return;
  }

  emptyState.style.display = 'none';
  contentRows.style.display = 'flex';
  spotlightSection.style.display = 'flex';

  renderSpotlight();
  renderContinueWatching();
  renderSeriesSection();
  renderMoviesSection();
  renderAllVideosSection();
  renderCategoriesAndTags();
}

/* ================= DEDICATED CATEGORIES & TAGS SECTION ================= */
function renderCategoriesAndTags() {
  const grid = document.getElementById('categoryTagsGrid');
  const countSub = document.getElementById('tagsCountSub');
  if (!grid) return;

  const allTags = mediaCatalog.all_tags || [];
  grid.innerHTML = '';

  if (countSub) {
    countSub.textContent = `${allTags.length} Categories`;
  }

  if (allTags.length === 0) {
    grid.innerHTML = `<p style="color: var(--text-sub); grid-column: 1/-1; text-align: center; padding: 20px;">No categories or folder tags detected.</p>`;
    return;
  }

  allTags.forEach(tagObj => {
    const card = document.createElement('div');
    card.className = 'category-tag-card';
    card.innerHTML = `
      <div class="tag-card-title">
        <svg class="n-icon" style="color: var(--primary-red);"><use href="#n-tag"></use></svg>
        <span>${tagObj.name}</span>
      </div>
      <div class="tag-card-count">${tagObj.count} Title${tagObj.count === 1 ? '' : 's'}</div>
    `;
    card.onclick = () => {
      filterByTag(tagObj.name);
    };
    grid.appendChild(card);
  });
}

function filterByTag(tagName) {
  const resultsSection = document.getElementById('searchResultsSection');
  const resultsGrid = document.getElementById('searchResultsGrid');
  const queryDisplay = document.getElementById('searchQueryDisplay');
  const countDisplay = document.getElementById('searchResultsCount');

  const q = tagName.toLowerCase();
  const matched = (mediaCatalog.all_videos || []).filter(v => {
    const hasTag = v.tags && v.tags.some(t => t.toLowerCase() === q || t.toLowerCase().includes(q));
    const inTitle = v.title.toLowerCase().includes(q);
    const inQuality = v.quality && v.quality.toLowerCase().includes(q);
    return hasTag || inTitle || inQuality;
  });

  queryDisplay.innerHTML = `<svg class="n-icon" style="color: var(--cyan-accent);"><use href="#n-tag"></use></svg> Tag Category: <span>"${tagName}"</span>`;
  countDisplay.textContent = `${matched.length} item${matched.length === 1 ? '' : 's'}`;
  resultsGrid.innerHTML = '';

  if (matched.length === 0) {
    resultsGrid.innerHTML = `<p style="color: var(--text-sub); grid-column: 1/-1; text-align: center; padding: 40px;">No titles found under category "${tagName}".</p>`;
  } else {
    matched.forEach(v => {
      if (v.is_series && v.episodes) {
        const card = createSeriesCard(v);
        resultsGrid.appendChild(card);
      } else {
        const card = createVideoCard(v, null, null, matched);
        resultsGrid.appendChild(card);
      }
    });
  }

  resultsSection.style.display = 'block';
  document.getElementById('spotlightSection').style.display = 'none';
  document.getElementById('contentRows').style.display = 'none';
  window.scrollTo({ top: 120, behavior: 'smooth' });
}
window.filterByTag = filterByTag;

/* ================= MOVIE SPOTLIGHT CONTROLLER ================= */
function renderSpotlight() {
  const list = mediaCatalog.spotlights || [];
  if (list.length === 0) return;

  currentSpotlightIdx = 0;
  updateSpotlightSlide(0);
  renderSpotlightIndicators();
  startSpotlightAutoplay();
}

function updateSpotlightSlide(idx) {
  const list = mediaCatalog.spotlights || [];
  if (idx < 0 || idx >= list.length) return;
  currentSpotlightIdx = idx;

  const item = list[idx];
  const backdrop = document.getElementById('spotlightBackdrop');
  const title = document.getElementById('spotlightTitle');
  const rank = document.getElementById('spotlightRank');
  const quality = document.getElementById('spotlightQuality');
  const audio = document.getElementById('spotlightAudio');
  const year = document.getElementById('spotlightYear');
  const type = document.getElementById('spotlightType');
  const size = document.getElementById('spotlightSize');
  const playBtn = document.getElementById('spotlightPlayBtn');
  const infoBtn = document.getElementById('spotlightInfoBtn');
  const myListBtn = document.getElementById('spotlightMyListBtn');
  const myListIcon = document.getElementById('spotlightMyListIcon');
  const tagsContainer = document.getElementById('spotlightTags');

  backdrop.style.backgroundImage = `url('${item.poster_url}')`;
  title.textContent = item.title;
  rank.innerHTML = `<i class="fas fa-bolt"></i> #${idx + 1} ${item.type === 'series' ? 'SERIES' : 'MOVIE'} SPOTLIGHT`;
  quality.textContent = item.quality || '1080p HD';
  audio.textContent = item.audio || '5.1 Surround';
  year.textContent = item.year || '2024';
  type.textContent = item.type === 'series' ? 'TV SERIES' : 'FEATURE FILM';
  size.textContent = item.size || '';

  // Render Spotlight Tags
  if (tagsContainer) {
    tagsContainer.innerHTML = '';
    (item.tags || []).forEach(t => {
      const pill = document.createElement('span');
      pill.className = 'spotlight-tag-pill';
      pill.textContent = t;
      pill.onclick = () => filterByTag(t);
      tagsContainer.appendChild(pill);
    });
  }

  if (item.type === 'series' && item.series) {
    playBtn.onclick = () => openSeriesModal(item.series);
    infoBtn.onclick = () => openSeriesModal(item.series);
  } else if (item.video) {
    playBtn.onclick = () => {
      window.location.href = `/watch/${item.video.id}`;
    };
    infoBtn.onclick = () => openDetailsModal(item.video);
  }

  const inList = myList.some(i => i.id === item.id);
  myListIcon.className = inList ? 'fas fa-check' : 'fas fa-plus';
  myListBtn.onclick = () => toggleMyList(item.video || item.series, myListIcon);

  // Update dots
  document.querySelectorAll('.spotlight-dot').forEach((dot, dIdx) => {
    dot.classList.toggle('active', dIdx === idx);
  });
}

function renderSpotlightIndicators() {
  const container = document.getElementById('spotlightIndicators');
  const list = mediaCatalog.spotlights || [];
  container.innerHTML = '';

  list.forEach((_, idx) => {
    const dot = document.createElement('div');
    dot.className = `spotlight-dot ${idx === currentSpotlightIdx ? 'active' : ''}`;
    dot.onclick = () => {
      updateSpotlightSlide(idx);
      startSpotlightAutoplay();
    };
    container.appendChild(dot);
  });
}

function startSpotlightAutoplay() {
  clearInterval(spotlightInterval);
  spotlightInterval = setInterval(() => {
    const list = mediaCatalog.spotlights || [];
    if (list.length > 1) {
      const nextIdx = (currentSpotlightIdx + 1) % list.length;
      updateSpotlightSlide(nextIdx);
    }
  }, 9000);
}

function initSpotlightControls() {
  document.getElementById('spotlightPrevBtn').onclick = () => {
    const list = mediaCatalog.spotlights || [];
    const prevIdx = (currentSpotlightIdx - 1 + list.length) % list.length;
    updateSpotlightSlide(prevIdx);
    startSpotlightAutoplay();
  };

  document.getElementById('spotlightNextBtn').onclick = () => {
    const list = mediaCatalog.spotlights || [];
    const nextIdx = (currentSpotlightIdx + 1) % list.length;
    updateSpotlightSlide(nextIdx);
    startSpotlightAutoplay();
  };
}

/* ================= TV SERIES SECTION & HUB ================= */
function renderSeriesSection() {
  const section = document.getElementById('seriesSection');
  const track = document.getElementById('seriesTrack');
  const subtext = document.getElementById('seriesCountSub');
  const series = mediaCatalog.series || [];

  if (series.length === 0) {
    section.style.display = 'none';
    return;
  }

  section.style.display = 'block';
  subtext.textContent = `${series.length} Series`;
  track.innerHTML = '';

  series.forEach(s => {
    const card = createSeriesCard(s);
    track.appendChild(card);
  });
}

function createSeriesCard(series) {
  const card = document.createElement('div');
  card.className = 'video-card';
  card.dataset.id = series.id;

  const inList = myList.some(i => i.id === series.id);
  const tagsHtml = (series.tags || []).slice(0, 3).map(t => `<span class="card-tag-pill" onclick="event.stopPropagation(); filterByTag('${t}');">${t}</span>`).join('');

  card.innerHTML = `
    <div class="card-thumb-wrapper">
      <img class="card-thumb" src="${series.poster_url}" alt="${series.title}" loading="lazy">
      <span class="card-type-badge">SERIES</span>
      <span class="card-episodes-badge"><i class="fas fa-layer-group"></i> ${series.total_episodes} EP</span>
      <span class="card-quality-badge">${series.quality || 'HD'}</span>
    </div>
    <div class="card-info">
      <div class="card-title" title="${series.title}">${series.title}</div>
      <div class="card-meta-row">
        <span>${series.year || '2024'} • TV Series</span>
        <span>${series.total_episodes} Episodes</span>
      </div>
      ${tagsHtml ? `<div class="card-tags-row">${tagsHtml}</div>` : ''}
      <div class="card-hover-actions">
        <button class="btn-card-action btn-card-play" title="View Episodes">
          <i class="fas fa-play"></i>
        </button>
        <button class="btn-card-action btn-card-list" title="Add to List">
          <i class="${inList ? 'fas fa-check' : 'fas fa-plus'}"></i>
        </button>
        <button class="btn-card-action btn-card-info" title="Series Hub">
          <i class="fas fa-list"></i>
        </button>
      </div>
    </div>
  `;

  const openHub = (e) => {
    e.stopPropagation();
    openSeriesModal(series);
  };

  card.addEventListener('click', openHub);
  card.querySelector('.btn-card-play').addEventListener('click', openHub);
  card.querySelector('.btn-card-info').addEventListener('click', openHub);

  card.querySelector('.btn-card-list').addEventListener('click', (e) => {
    e.stopPropagation();
    const icon = card.querySelector('.btn-card-list i');
    toggleMyList(series, icon);
  });

  return card;
}

function openSeriesModal(series) {
  const modal = document.getElementById('seriesModal');
  const banner = document.getElementById('seriesModalBanner');
  const title = document.getElementById('seriesModalTitle');
  const epCount = document.getElementById('seriesModalEpCount');
  const quality = document.getElementById('seriesModalQuality');
  const year = document.getElementById('seriesModalYear');
  const tabsContainer = document.getElementById('seasonTabsContainer');
  const playAllBtn = document.getElementById('seriesPlayAllBtn');
  const tagsRow = document.getElementById('seriesModalTags');

  banner.style.backgroundImage = `url('${series.poster_url}')`;
  title.textContent = series.title;
  epCount.textContent = `${series.total_episodes} Episodes`;
  quality.textContent = series.quality || '1080p HD';
  year.textContent = series.year || '2024';

  if (tagsRow) {
    tagsRow.innerHTML = '';
    (series.tags || []).forEach(t => {
      const span = document.createElement('span');
      span.className = 'modal-tag-pill';
      span.textContent = t;
      span.onclick = () => {
        closeSeriesModal();
        filterByTag(t);
      };
      tagsRow.appendChild(span);
    });
  }

  playAllBtn.onclick = () => {
    closeSeriesModal();
    if (series.episodes && series.episodes.length > 0) {
      window.niraPlayer.open(series.episodes[0], series.episodes);
    }
  };

  // Render Season Tabs
  const seasonKeys = Object.keys(series.seasons || {}).sort((a, b) => parseInt(a) - parseInt(b));
  tabsContainer.innerHTML = '';

  if (seasonKeys.length > 0) {
    seasonKeys.forEach((sNum, idx) => {
      const tab = document.createElement('button');
      tab.className = `season-tab-btn ${idx === 0 ? 'active' : ''}`;
      tab.textContent = `Season ${sNum}`;
      tab.onclick = () => {
        document.querySelectorAll('.season-tab-btn').forEach(b => b.classList.remove('active'));
        tab.classList.add('active');
        renderSeasonEpisodes(series, sNum);
      };
      tabsContainer.appendChild(tab);
    });
    renderSeasonEpisodes(series, seasonKeys[0]);
  } else {
    renderSeasonEpisodes(series, null);
  }

  modal.style.display = 'flex';
  document.body.style.overflow = 'hidden';
}

function renderSeasonEpisodes(series, seasonNum) {
  const grid = document.getElementById('seriesEpisodesGrid');
  grid.innerHTML = '';

  const episodes = seasonNum && series.seasons[seasonNum] ? series.seasons[seasonNum] : series.episodes;

  episodes.forEach((ep, idx) => {
    const item = document.createElement('div');
    item.className = 'episode-card-item';
    item.innerHTML = `
      <div class="ep-card-left">
        <span class="ep-badge-num">${ep.episode || (idx + 1)}</span>
        <div>
          <div class="ep-card-title">${ep.title}</div>
          <div class="ep-card-meta">${ep.quality || 'HD'} • ${ep.size || ''} • ${ep.filename}</div>
        </div>
      </div>
      <button class="btn btn-primary" style="padding: 8px 18px; font-size: 0.85rem;">
        <i class="fas fa-play"></i> Play
      </button>
    `;
    item.onclick = () => {
      closeSeriesModal();
      window.location.href = `/watch/${ep.id}`;
    };
    grid.appendChild(item);
  });
}

function closeSeriesModal() {
  document.getElementById('seriesModal').style.display = 'none';
  document.body.style.overflow = '';
}

/* ================= MOVIES & ALL VIDEOS SECTIONS ================= */
function renderMoviesSection() {
  const section = document.getElementById('moviesSection');
  const track = document.getElementById('moviesTrack');
  const subtext = document.getElementById('moviesCountSub');
  const movies = mediaCatalog.movies || [];

  if (movies.length === 0) {
    section.style.display = 'none';
    return;
  }

  section.style.display = 'block';
  subtext.textContent = `${movies.length} Movies`;
  track.innerHTML = '';

  movies.forEach(m => {
    const card = createVideoCard(m, null, null, movies);
    track.appendChild(card);
  });
}

function renderAllVideosSection() {
  const section = document.getElementById('allVideosSection');
  const track = document.getElementById('allVideosTrack');
  const subtext = document.getElementById('allVideosCountSub');
  const videos = mediaCatalog.all_videos || [];

  if (videos.length === 0) {
    section.style.display = 'none';
    return;
  }

  section.style.display = 'block';
  subtext.textContent = `${videos.length} Videos`;
  track.innerHTML = '';

  videos.forEach(v => {
    const card = createVideoCard(v, null, null, videos);
    track.appendChild(card);
  });
}

function removeContinueWatching(videoId) {
  let saved = JSON.parse(localStorage.getItem('nira_continue_watching') || '[]');
  saved = saved.filter(item => item.id !== videoId);
  localStorage.setItem('nira_continue_watching', JSON.stringify(saved));
  
  // Also clean resume bookmark
  localStorage.removeItem(`nira_playback_${videoId}`);
  
  renderContinueWatching();
  showToast('Removed from Continue Watching');
}
window.removeContinueWatching = removeContinueWatching;

function renderContinueWatching() {
  const section = document.getElementById('continueWatchingSection');
  const track = document.getElementById('continueWatchingTrack');
  const saved = JSON.parse(localStorage.getItem('nira_continue_watching') || '[]');

  if (!saved || saved.length === 0) {
    section.style.display = 'none';
    return;
  }

  section.style.display = 'block';
  track.innerHTML = '';

  saved.forEach(item => {
    const video = mediaCatalog.all_videos.find(v => v.id === item.id) || item.video;
    if (!video) return;

    const card = createVideoCard(video, item.progressPercent, item.time, [video], true);
    track.appendChild(card);
  });
}
window.renderContinueWatching = renderContinueWatching;

function createVideoCard(video, progressPercent = null, resumeTime = null, playlist = [], isContinueWatching = false) {
  const card = document.createElement('div');
  card.className = 'video-card';
  card.dataset.id = video.id;

  const inList = myList.some(i => i.id === video.id);
  const tagsHtml = (video.tags || []).slice(0, 3).map(t => `<span class="card-tag-pill" onclick="event.stopPropagation(); filterByTag('${t}');">${t}</span>`).join('');

  card.innerHTML = `
    <div class="card-thumb-wrapper">
      <img class="card-thumb" src="${video.poster_url}" alt="${video.title}" loading="lazy" onerror="captureVideoFrameFallback(this, '${video.stream_url}')">
      <span class="card-quality-badge">${video.quality || 'HD'}</span>
      ${video.is_series && video.episode_label ? `<span class="card-type-badge">${video.episode_label}</span>` : ''}
      ${isContinueWatching ? `
        <button class="btn-card-remove-cw" title="Remove from Continue Watching" onclick="event.stopPropagation(); removeContinueWatching('${video.id}');">
          <svg class="n-icon"><use href="#n-times"></use></svg>
        </button>
      ` : ''}
      ${progressPercent !== null ? `
        <div class="card-progress-container">
          <div class="card-progress-bar" style="width: ${progressPercent}%;"></div>
        </div>
      ` : ''}
    </div>
    <div class="card-info">
      <div class="card-title" title="${video.title}">${video.title}</div>
      <div class="card-meta-row">
        <span>${video.year || '2024'} • ${video.size || ''}</span>
        <span>${video.audio || '5.1 Surround'}</span>
      </div>
      ${tagsHtml ? `<div class="card-tags-row">${tagsHtml}</div>` : ''}
      <div class="card-hover-actions">
        <button class="btn-card-action btn-card-play" title="Play Video">
          <i class="fas fa-play"></i>
        </button>
        <button class="btn-card-action btn-card-list" title="Add to List">
          <i class="${inList ? 'fas fa-check' : 'fas fa-plus'}"></i>
        </button>
        <button class="btn-card-action btn-card-info" title="Details">
          <i class="fas fa-info"></i>
        </button>
      </div>
    </div>
  `;

  const openPlay = (e) => {
    e.stopPropagation();
    window.location.href = `/watch/${video.id}`;
  };

  card.addEventListener('click', openPlay);
  card.querySelector('.btn-card-play').addEventListener('click', openPlay);

  card.querySelector('.btn-card-list').addEventListener('click', (e) => {
    e.stopPropagation();
    const icon = card.querySelector('.btn-card-list i');
    toggleMyList(video, icon);
  });

  card.querySelector('.btn-card-info').addEventListener('click', (e) => {
    e.stopPropagation();
    openDetailsModal(video);
  });

  return card;
}

function scrollCarousel(carouselId, direction) {
  const map = {
    'continue-watching': 'continueWatchingTrack',
    'series': 'seriesTrack',
    'movies': 'moviesTrack',
    'all_videos': 'allVideosTrack'
  };
  const track = document.getElementById(map[carouselId] || `${carouselId}Track`);
  if (track) {
    const scrollAmount = track.clientWidth * 0.75 * direction;
    track.scrollBy({ left: scrollAmount, behavior: 'smooth' });
  }
}

/* ================= DETAILS MODAL ================= */
function openDetailsModal(video) {
  const modal = document.getElementById('detailsModal');
  const banner = document.getElementById('modalBanner');
  const title = document.getElementById('modalTitle');
  const year = document.getElementById('modalYear');
  const quality = document.getElementById('modalQuality');
  const audio = document.getElementById('modalAudio');
  const size = document.getElementById('modalSize');
  const desc = document.getElementById('modalDesc');
  const format = document.getElementById('modalFormat');
  const path = document.getElementById('modalPath');
  const sub = document.getElementById('modalSubtitles');
  const playBtn = document.getElementById('modalPlayBtn');
  const myListBtn = document.getElementById('modalMyListBtn');
  const myListIcon = document.getElementById('modalMyListIcon');
  const tagsRow = document.getElementById('detailsModalTags');

  banner.style.backgroundImage = `url('${video.poster_url}')`;
  title.textContent = video.title;
  year.textContent = video.year || '2024';
  quality.textContent = video.quality || '1080p HD';
  audio.textContent = video.audio || '5.1 Audio';
  size.textContent = video.size || '';
  desc.textContent = `Streaming file '${video.filename}' directly across LAN with hardware acceleration.`;
  format.textContent = `${video.ext || 'MP4'} Video`;
  path.textContent = video.rel_path;
  sub.textContent = video.has_subtitles ? 'English (WebVTT)' : 'None';

  if (tagsRow) {
    tagsRow.innerHTML = '';
    (video.tags || []).forEach(t => {
      const span = document.createElement('span');
      span.className = 'modal-tag-pill';
      span.textContent = t;
      span.onclick = () => {
        closeDetailsModal();
        filterByTag(t);
      };
      tagsRow.appendChild(span);
    });
  }

  playBtn.onclick = () => {
    closeDetailsModal();
    window.location.href = `/watch/${video.id}`;
  };

  const inList = myList.some(item => item.id === video.id);
  myListIcon.className = inList ? 'fas fa-check' : 'fas fa-plus';
  myListBtn.onclick = () => toggleMyList(video, myListIcon);

  modal.style.display = 'flex';
  document.body.style.overflow = 'hidden';
}

function closeDetailsModal() {
  document.getElementById('detailsModal').style.display = 'none';
  document.body.style.overflow = '';
}

/* ================= LAN & FOLDER MODALS ================= */
function openLanModal() {
  const modal = document.getElementById('lanModal');
  const container = document.getElementById('lanInterfacesList');
  const ifaces = serverInfo.interfaces && serverInfo.interfaces.length > 0 ? serverInfo.interfaces : [
    { name: 'LAN Network', ip: serverInfo.lan_ip, url: serverInfo.lan_url }
  ];

  container.innerHTML = '';
  ifaces.forEach(iface => {
    const item = document.createElement('div');
    item.className = 'lan-interface-card';
    item.innerHTML = `
      <div class="lan-iface-header">
        <span class="lan-iface-name"><i class="fas fa-network-wired"></i> ${iface.name}</span>
        <span class="lan-iface-ip">${iface.ip}</span>
      </div>
      <div class="lan-url-box">
        <input type="text" readonly value="${iface.url}">
        <button class="btn btn-primary btn-copy" onclick="copySpecificUrl('${iface.url}')"><i class="fas fa-copy"></i> Copy</button>
      </div>
    `;
    container.appendChild(item);
  });

  modal.style.display = 'flex';
  document.body.style.overflow = 'hidden';
}

function closeLanModal() {
  document.getElementById('lanModal').style.display = 'none';
  document.body.style.overflow = '';
}

function copySpecificUrl(url) {
  navigator.clipboard.writeText(url).then(() => {
    showToast(`📋 Copied: ${url}`);
  }).catch(() => {
    showToast(`📋 ${url}`);
  });
}

function updateLanUI() {
  const badge = document.getElementById('navbarLanIp');
  if (badge) {
    badge.textContent = `LAN: ${serverInfo.lan_ip}:${serverInfo.port}`;
  }
  const settingsTotal = document.getElementById('settingsTotalVideos');
  const settingsPath = document.getElementById('settingsFullPath');
  if (settingsTotal) settingsTotal.textContent = mediaCatalog.total_count || 0;
  if (settingsPath) settingsPath.textContent = mediaCatalog.target_dir || './media';
}

function openFolderModal() {
  const modal = document.getElementById('folderModal');
  const input = document.getElementById('folderPathInput');
  input.value = mediaCatalog.target_dir || './media';
  document.getElementById('settingsTotalVideos').textContent = mediaCatalog.total_count || 0;
  document.getElementById('settingsFullPath').textContent = mediaCatalog.target_dir || './media';
  syncGlobalStreamModeUI();
  modal.style.display = 'flex';
  document.body.style.overflow = 'hidden';
}

function closeFolderModal() {
  document.getElementById('folderModal').style.display = 'none';
  document.body.style.overflow = '';
}

function setGlobalStreamMode(mode) {
  localStorage.setItem('nira_stream_mode', mode);
  syncGlobalStreamModeUI(mode);
  if (window.niraPlayer) {
    window.niraPlayer.setStreamMode(mode);
  } else {
    showToast(mode === 'compressed' ? '📉 Compressed Stream (Less Network Usage)' : '⚡ Direct Stream (Max Quality • More Network)');
  }
}
window.setGlobalStreamMode = setGlobalStreamMode;

function syncGlobalStreamModeUI(mode) {
  const currentMode = mode || localStorage.getItem('nira_stream_mode') || 'direct';
  const directCard = document.getElementById('modalModeDirect');
  const compCard = document.getElementById('modalModeCompressed');
  if (directCard) directCard.classList.toggle('active', currentMode === 'direct');
  if (compCard) compCard.classList.toggle('active', currentMode === 'compressed');
}
window.syncGlobalStreamModeUI = syncGlobalStreamModeUI;

/* ================= LIVE SEARCH & NAVIGATION ================= */
function initSearch() {
  const searchInput = document.getElementById('searchInput');
  const clearBtn = document.getElementById('searchClearBtn');
  const resultsSection = document.getElementById('searchResultsSection');
  const resultsGrid = document.getElementById('searchResultsGrid');
  const queryDisplay = document.getElementById('searchQueryDisplay');
  const countDisplay = document.getElementById('searchResultsCount');

  searchInput.addEventListener('input', (e) => {
    const q = e.target.value.trim().toLowerCase();
    clearBtn.style.display = q ? 'block' : 'none';

    if (!q) {
      resultsSection.style.display = 'none';
      document.getElementById('spotlightSection').style.display = 'flex';
      document.getElementById('contentRows').style.display = 'flex';
      return;
    }

    const matched = mediaCatalog.all_videos.filter(v => 
      v.title.toLowerCase().includes(q) ||
      v.filename.toLowerCase().includes(q) ||
      (v.quality && v.quality.toLowerCase().includes(q)) ||
      (v.year && String(v.year).includes(q)) ||
      (v.tags && v.tags.some(t => t.toLowerCase().includes(q)))
    );

    queryDisplay.textContent = `Search: "${e.target.value}"`;
    countDisplay.textContent = `${matched.length} title${matched.length === 1 ? '' : 's'} found`;
    resultsGrid.innerHTML = '';

    matched.forEach(v => {
      const card = createVideoCard(v, null, null, matched);
      resultsGrid.appendChild(card);
    });

    resultsSection.style.display = 'block';
    document.getElementById('spotlightSection').style.display = 'none';
    document.getElementById('contentRows').style.display = 'none';
  });

  clearBtn.addEventListener('click', () => {
    searchInput.value = '';
    clearBtn.style.display = 'none';
    resultsSection.style.display = 'none';
    document.getElementById('spotlightSection').style.display = 'flex';
    document.getElementById('contentRows').style.display = 'flex';
  });
}

function initNavLinks() {
  const links = document.querySelectorAll('.nav-item');
  links.forEach(link => {
    link.addEventListener('click', (e) => {
      e.preventDefault();
      links.forEach(l => l.classList.remove('active'));
      link.classList.add('active');

      const filter = link.dataset.filter;
      currentActiveFilter = filter;
      applyNavFilter(filter);
    });
  });
}

function applyNavFilter(filter) {
  const resultsSection = document.getElementById('searchResultsSection');
  const resultsGrid = document.getElementById('searchResultsGrid');
  const queryDisplay = document.getElementById('searchQueryDisplay');
  const countDisplay = document.getElementById('searchResultsCount');

  if (filter === 'all') {
    resultsSection.style.display = 'none';
    document.getElementById('spotlightSection').style.display = 'flex';
    document.getElementById('contentRows').style.display = 'flex';
    return;
  }

  if (filter === 'tags') {
    resultsSection.style.display = 'none';
    document.getElementById('spotlightSection').style.display = 'flex';
    document.getElementById('contentRows').style.display = 'flex';
    const tagsSec = document.getElementById('tagsSection');
    if (tagsSec) {
      tagsSec.scrollIntoView({ behavior: 'smooth' });
    }
    return;
  }

  let items = [];
  if (filter === 'spotlight') {
    items = mediaCatalog.spotlights.map(s => s.video || s.series).filter(Boolean);
    queryDisplay.textContent = 'Movie & Series Spotlights';
  } else if (filter === 'movies') {
    items = mediaCatalog.movies;
    queryDisplay.textContent = 'All Movies';
  } else if (filter === 'series') {
    items = mediaCatalog.series;
    queryDisplay.textContent = 'All TV Series & Shows';
  } else if (filter === 'all_videos') {
    items = mediaCatalog.all_videos;
    queryDisplay.textContent = 'All Library Videos';
  } else if (filter === 'mylist') {
    items = myList;
    queryDisplay.textContent = 'My Watchlist';
  }

  countDisplay.textContent = `${items.length} item${items.length === 1 ? '' : 's'}`;
  resultsGrid.innerHTML = '';

  if (items.length === 0) {
    resultsGrid.innerHTML = `<p style="color: var(--text-sub); grid-column: 1/-1; text-align: center; padding: 40px;">No titles found.</p>`;
  } else {
    items.forEach(item => {
      if (item.type === 'series' || item.episodes) {
        const card = createSeriesCard(item);
        resultsGrid.appendChild(card);
      } else {
        const card = createVideoCard(item, null, null, items);
        resultsGrid.appendChild(card);
      }
    });
  }

  resultsSection.style.display = 'block';
  document.getElementById('spotlightSection').style.display = 'none';
  document.getElementById('contentRows').style.display = 'none';
}

/* ================= MY LIST ================= */
function toggleMyList(item, iconEl) {
  const idx = myList.findIndex(i => i.id === item.id);
  if (idx > -1) {
    myList.splice(idx, 1);
    if (iconEl) iconEl.className = 'fas fa-plus';
    showToast(`Removed from My List`);
  } else {
    myList.push(item);
    if (iconEl) iconEl.className = 'fas fa-check';
    showToast(`Added "${item.title}" to My List`);
  }
  localStorage.setItem('nira_my_list', JSON.stringify(myList));
  updateMyListBadge();

  if (currentActiveFilter === 'mylist') {
    applyNavFilter('mylist');
  }
}

function updateMyListBadge() {
  const badge = document.getElementById('myListCount');
  if (badge) badge.textContent = myList.length;
}

/* ================= MODALS & NAVBAR INITIALIZATION ================= */
function initModals() {
  document.getElementById('modalCloseBtn').addEventListener('click', closeDetailsModal);
  document.getElementById('lanShareBtn').addEventListener('click', openLanModal);
  document.getElementById('folderSettingsBtn').addEventListener('click', openFolderModal);
  document.getElementById('rescanBtn').addEventListener('click', triggerRescan);

  window.addEventListener('click', (e) => {
    if (e.target.classList.contains('modal-backdrop')) {
      closeDetailsModal();
      closeLanModal();
      closeFolderModal();
      closeSeriesModal();
    }
  });
}

function initNavbarScroll() {
  const nav = document.getElementById('mainNavbar');
  window.addEventListener('scroll', () => {
    if (window.scrollY > 40) {
      nav.classList.add('scrolled');
    } else {
      nav.classList.remove('scrolled');
    }
  });
}

function showToast(msg) {
  const container = document.getElementById('toastContainer');
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.innerHTML = `<i class="fas fa-circle-check" style="color: var(--primary-red);"></i> ${msg}`;
  container.appendChild(toast);

  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateX(50px)';
    toast.style.transition = 'all 0.3s ease';
    setTimeout(() => toast.remove(), 300);
  }, 3500);
}

// Client-side HTML5 Video Canvas Frame Extractor Fallback
function captureVideoFrameFallback(imgEl, streamUrl) {
  if (!imgEl || imgEl.dataset.fallbackTried) return;
  imgEl.dataset.fallbackTried = "true";

  const tempVideo = document.createElement('video');
  tempVideo.src = `${streamUrl}?quality=low`;
  tempVideo.crossOrigin = 'anonymous';
  tempVideo.muted = true;
  tempVideo.preload = 'metadata';
  tempVideo.currentTime = 1.5;

  tempVideo.onseeked = () => {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 480;
      canvas.height = 270;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(tempVideo, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
      if (dataUrl && dataUrl.length > 500) {
        imgEl.src = dataUrl;
      }
    } catch (e) {
      // Ignore cross-origin canvas errors if any
    }
  };

  tempVideo.onerror = () => {
    // If stream fails, keep current SVG
  };
}

