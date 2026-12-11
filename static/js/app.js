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

    if (mediaCatalog.site_settings) {
      const ss = mediaCatalog.site_settings;
      const ft = document.getElementById('footerTagline');
      if (ft && ss.site_tagline) ft.textContent = ss.site_tagline;
      const fd = document.getElementById('footerDesc');
      if (fd && ss.site_description) fd.textContent = ss.site_description;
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
  const showcaseMovies = mediaCatalog.showcase_movies || [];
  const showcaseSeries = mediaCatalog.showcase_series || [];
  const hasShowcase = (showcaseMovies.length + showcaseSeries.length) > 0;
  
  const curatedEmptyState = document.getElementById('curatedEmptyState');
  const emptyState = document.getElementById('emptyState');
  const contentRows = document.getElementById('contentRows');
  const spotlightSection = document.getElementById('spotlightSection');
  const detectedCount = document.getElementById('detectedFilesCount');
  if (detectedCount) detectedCount.textContent = `${mediaCatalog.total_count || 0}+`;

  // Curated showcase home page: If no movies/series have been published yet, show clean empty state
  if (!hasShowcase) {
    if (curatedEmptyState) curatedEmptyState.style.display = 'flex';
    if (emptyState) emptyState.style.display = 'none';
    if (contentRows) contentRows.style.display = 'none';
    if (spotlightSection) spotlightSection.style.display = 'none';
    return;
  }

  if (curatedEmptyState) curatedEmptyState.style.display = 'none';
  if (emptyState) emptyState.style.display = 'none';
  if (contentRows) contentRows.style.display = 'flex';
  if (spotlightSection) spotlightSection.style.display = 'flex';

  renderSpotlight();
  renderContinueWatching();
  renderSeriesSection();
  renderMoviesSection();
  // Raw storage files hidden from Home page (only curated showcase appears on Home)
  const allSec = document.getElementById('allVideosSection');
  if (allSec) allSec.style.display = 'none';
  renderCategoriesAndTags();
}

function renderTagFilterBar() {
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

  if (item.watch_url) {
    playBtn.onclick = () => { window.location.href = item.watch_url; };
    infoBtn.onclick = () => { window.location.href = item.watch_url; };
  } else if (item.type === 'series' && item.series) {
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
  const series = mediaCatalog.showcase_series || [];

  if (series.length === 0) {
    section.style.display = 'none';
    return;
  }

  section.style.display = 'block';
  subtext.textContent = `${series.length} Series`;
  track.innerHTML = '';

  series.forEach(s => {
    const card = createShowcaseSeriesCard(s);
    track.appendChild(card);
  });
}

function createShowcaseSeriesCard(series) {
  const card = document.createElement('div');
  card.className = 'video-card';
  card.dataset.id = series.id;
  card.dataset.slug = series.slug;

  const tagsHtml = (series.tags || []).slice(0, 3).map(t => `<span class="card-tag-pill" onclick="event.stopPropagation(); filterByTag('${t}');">${t}</span>`).join('');
  const watchUrl = series.watch_url || `/${series.slug}/1`;

  card.innerHTML = `
    <div class="card-thumb-wrapper">
      <img class="card-thumb" src="${series.poster_url || '/static/img/default_poster.svg'}" alt="${series.title}" loading="lazy" onerror="this.onerror=null; this.src='/static/img/default_poster.svg'">
      <span class="card-slug-badge">/${series.slug}/1</span>
      <span class="card-type-badge">SERIES</span>
      <span class="card-episodes-badge"><i class="fas fa-layer-group"></i> ${series.total_episodes || 0} EP</span>
    </div>
    <div class="card-info">
      <div class="card-title" title="${series.title}">${series.title}</div>
      <div class="card-meta-row">
        <span>${series.year || '2026'} • TV Series</span>
        <span>${series.total_episodes || 0} Episodes</span>
      </div>
      ${tagsHtml ? `<div class="card-tags-row">${tagsHtml}</div>` : ''}
      <div class="card-action-bar">
        <button class="btn-card-edit" onclick="event.stopPropagation(); editShowcaseItem('${series.id}')" title="Edit Series">
          <i class="fas fa-edit"></i> Edit
        </button>
        <button class="btn-card-del" onclick="event.stopPropagation(); deleteShowcaseItem('${series.id}', '${series.title}')" title="Delete">
          <i class="fas fa-trash"></i>
        </button>
      </div>
      <div class="card-hover-actions">
        <button class="btn-card-action btn-card-play" title="Watch Series">
          <i class="fas fa-play"></i>
        </button>
      </div>
    </div>
  `;

  const openPlay = (e) => {
    e.stopPropagation();
    window.location.href = watchUrl;
  };

  card.addEventListener('click', openPlay);
  const pBtn = card.querySelector('.btn-card-play');
  if (pBtn) pBtn.addEventListener('click', openPlay);

  return card;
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
  const movies = mediaCatalog.showcase_movies || [];

  if (movies.length === 0) {
    section.style.display = 'none';
    return;
  }

  section.style.display = 'block';
  subtext.textContent = `${movies.length} Movies`;
  track.innerHTML = '';

  movies.forEach(m => {
    const card = createShowcaseMovieCard(m);
    track.appendChild(card);
  });
}

function createShowcaseMovieCard(movie) {
  const card = document.createElement('div');
  card.className = 'video-card';
  card.dataset.id = movie.id;
  card.dataset.slug = movie.slug;

  const inList = myList.some(i => i.id === movie.id);
  const tagsHtml = (movie.tags || []).slice(0, 3).map(t => `<span class="card-tag-pill" onclick="event.stopPropagation(); filterByTag('${t}');">${t}</span>`).join('');
  const watchUrl = movie.watch_url || `/${movie.slug}`;

  card.innerHTML = `
    <div class="card-thumb-wrapper">
      <img class="card-thumb" src="${movie.poster_url || '/static/img/default_poster.svg'}" alt="${movie.title}" loading="lazy" onerror="this.onerror=null; this.src='/static/img/default_poster.svg'">
      <span class="card-slug-badge">/${movie.slug}</span>
      <span class="card-quality-badge">${movie.quality || '1080p FHD'}</span>
    </div>
    <div class="card-info">
      <div class="card-title" title="${movie.title}">${movie.title}</div>
      <div class="card-meta-row">
        <span>${movie.year || '2026'} • Movie</span>
        <span>${movie.size || ''}</span>
      </div>
      ${tagsHtml ? `<div class="card-tags-row">${tagsHtml}</div>` : ''}
      <div class="card-action-bar">
        <button class="btn-card-edit" onclick="event.stopPropagation(); editShowcaseItem('${movie.id}')" title="Edit Movie">
          <i class="fas fa-edit"></i> Edit
        </button>
        <button class="btn-card-del" onclick="event.stopPropagation(); deleteShowcaseItem('${movie.id}', '${movie.title}')" title="Delete">
          <i class="fas fa-trash"></i>
        </button>
      </div>
      <div class="card-hover-actions">
        <button class="btn-card-action btn-card-play" title="Play Movie">
          <i class="fas fa-play"></i>
        </button>
        <button class="btn-card-action btn-card-list" title="Add to List">
          <i class="${inList ? 'fas fa-check' : 'fas fa-plus'}"></i>
        </button>
      </div>
    </div>
  `;

  const openPlay = (e) => {
    e.stopPropagation();
    window.location.href = watchUrl;
  };

  card.addEventListener('click', openPlay);
  const pBtn = card.querySelector('.btn-card-play');
  if (pBtn) pBtn.addEventListener('click', openPlay);
  const lBtn = card.querySelector('.btn-card-list');
  if (lBtn) lBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const icon = lBtn.querySelector('i');
    toggleMyList(movie, icon);
  });

  return card;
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
    items = (mediaCatalog.showcase_movies && mediaCatalog.showcase_movies.length > 0) ? mediaCatalog.showcase_movies : mediaCatalog.movies;
    queryDisplay.textContent = 'Movies';
  } else if (filter === 'series') {
    items = (mediaCatalog.showcase_series && mediaCatalog.showcase_series.length > 0) ? mediaCatalog.showcase_series : mediaCatalog.series;
    queryDisplay.textContent = 'TV Series & Shows';
  } else if (filter === 'all_videos') {
    items = mediaCatalog.all_videos;
    queryDisplay.textContent = 'All Library Videos (Storage)';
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
      if (item.slug && item.type === 'movie') {
        const card = createShowcaseMovieCard(item);
        resultsGrid.appendChild(card);
      } else if (item.slug && item.type === 'series') {
        const card = createShowcaseSeriesCard(item);
        resultsGrid.appendChild(card);
      } else if (item.type === 'series' || item.episodes) {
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

// ================= WEBSITE COMPLIANCE & POLISH HELPERS =================
function checkCookieConsent() {
  if (!localStorage.getItem('nira_cookie_accepted')) {
    const banner = document.getElementById('cookieBanner');
    if (banner) banner.style.display = 'flex';
  }
}

function acceptCookies() {
  localStorage.setItem('nira_cookie_accepted', 'true');
  const banner = document.getElementById('cookieBanner');
  if (banner) banner.style.display = 'none';
  showToast('Cookie & local storage preferences saved');
}

function openPrivacyModal() {
  const m = document.getElementById('privacyModal');
  if (m) m.style.display = 'flex';
}

function closePrivacyModal() {
  const m = document.getElementById('privacyModal');
  if (m) m.style.display = 'none';
}

function openTermsModal() {
  const m = document.getElementById('termsModal');
  if (m) m.style.display = 'flex';
}

function closeTermsModal() {
  const m = document.getElementById('termsModal');
  if (m) m.style.display = 'none';
}

function openRefundModal() {
  const m = document.getElementById('refundModal');
  if (m) m.style.display = 'flex';
}

function closeRefundModal() {
  const m = document.getElementById('refundModal');
  if (m) m.style.display = 'none';
}

function openCookieModal() {
  const m = document.getElementById('cookieModal');
  if (m) m.style.display = 'flex';
}

function closeCookieModal() {
  const m = document.getElementById('cookieModal');
  if (m) m.style.display = 'none';
}

function openShortcutsModal() {
  const m = document.getElementById('shortcutsModal');
  if (m) m.style.display = 'flex';
}

function closeShortcutsModal() {
  const m = document.getElementById('shortcutsModal');
  if (m) m.style.display = 'none';
}

function openDataDeletionModal() {
  const m = document.getElementById('dataDeletionModal');
  if (m) m.style.display = 'flex';
}

function closeDataDeletionModal() {
  const m = document.getElementById('dataDeletionModal');
  if (m) m.style.display = 'none';
}

function purgeAllLocalData() {
  openDataDeletionModal();
}

function confirmPurgeAllData() {
  try {
    localStorage.clear();
    // Keep preference that user acknowledged banner so they don't get trapped
    localStorage.setItem('nira_cookie_accepted', 'true');
  } catch (e) {
    console.error('Error clearing localStorage:', e);
  }
  closeDataDeletionModal();
  closePrivacyModal();
  closeCookieModal();
  showToast('🗑️ All local data, bookmarks, and preferences have been purged.');
  setTimeout(() => {
    window.location.reload();
  }, 1000);
}

function toggleUploadButtonState() {
  const btn = document.getElementById('btnStartUpload');
  const consent = document.getElementById('uploadConsentCheck');
  if (btn) {
    btn.disabled = !(selectedUploadFile && (!consent || consent.checked));
  }
}

// Global keyboard accessibility listener (Item 15)
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closeCreateModal();
    closeUploadModal();
    closePrivacyModal();
    closeTermsModal();
    closeRefundModal();
    closeCookieModal();
    closeShortcutsModal();
    closeDataDeletionModal();
  }
  if (e.key === '?' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) {
    openShortcutsModal();
  }
});

document.addEventListener('DOMContentLoaded', () => {
  checkCookieConsent();
});

/* ================= SHOWCASE CREATOR & UPLOADER MODULE ================= */

let availableVideosList = [];
let builderSeasonsData = { '1': [] };
let isSlugManuallyEdited = false;
let selectedUploadFile = null;

async function loadAvailableVideos() {
  try {
    const res = await fetch('/api/available_videos');
    const data = await res.json();
    if (data.success) {
      availableVideosList = data.videos || [];
      populateVideoSelectDropdown(availableVideosList);
    }
  } catch (e) {
    console.error('Failed to load available videos:', e);
  }
}

function populateVideoSelectDropdown(videos) {
  const select = document.getElementById('createVideoSelect');
  if (!select) return;
  const currentVal = select.value;
  select.innerHTML = '';
  
  if (videos.length === 0) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = '-- No matching video files found --';
    select.appendChild(opt);
    return;
  }

  videos.forEach(v => {
    const opt = document.createElement('option');
    opt.value = v.id;
    opt.textContent = `${v.rel_path} (${v.size || 'HD'})`;
    opt.dataset.path = v.rel_path;
    opt.dataset.title = v.title;
    opt.dataset.poster = v.poster_url;
    if (v.id === currentVal) opt.selected = true;
    select.appendChild(opt);
  });
}

function filterAvailableVideos(query) {
  const q = (query || '').toLowerCase().trim();
  if (!q) {
    populateVideoSelectDropdown(availableVideosList);
    return;
  }
  const filtered = availableVideosList.filter(v => 
    v.rel_path.toLowerCase().includes(q) || v.title.toLowerCase().includes(q)
  );
  populateVideoSelectDropdown(filtered);
}

function openCreateModal(initialData = null) {
  isSlugManuallyEdited = false;
  loadAvailableVideos();

  const modal = document.getElementById('createModal');
  const heading = document.getElementById('createModalHeading');
  const form = document.getElementById('createContentForm');
  form.reset();

  builderSeasonsData = { '1': [] };

  if (initialData) {
    heading.textContent = `✏️ Edit ${initialData.title}`;
    document.getElementById('createItemId').value = initialData.id || '';
    document.getElementById('createItemType').value = initialData.type || 'movie';
    document.getElementById('createTitle').value = initialData.title || '';
    document.getElementById('createSlug').value = initialData.slug || '';
    document.getElementById('slugPreviewText').textContent = initialData.slug || '';
    document.getElementById('createYear').value = initialData.year || '';
    document.getElementById('createDesc').value = initialData.description || '';
    document.getElementById('createTags').value = (initialData.tags || []).join(', ');
    document.getElementById('createPosterUrl').value = initialData.poster_url || '';
    document.getElementById('createPosterPreview').src = initialData.poster_url || '/static/img/default_poster.svg';

    switchCreateType(initialData.type || 'movie');

    if (initialData.type === 'movie') {
      setTimeout(() => {
        const select = document.getElementById('createVideoSelect');
        if (select && initialData.video_id) select.value = initialData.video_id;
      }, 200);
    } else if (initialData.type === 'series') {
      builderSeasonsData = initialData.seasons || { '1': [] };
      renderSeasonsBuilder();
    }
  } else {
    heading.textContent = '✨ Add & Publish Content';
    document.getElementById('createItemId').value = '';
    document.getElementById('createItemType').value = 'quick';
    document.getElementById('slugPreviewText').textContent = 'your-title';
    document.getElementById('createPosterPreview').src = '/static/img/default_poster.svg';
    switchCreateType('quick');
    loadQuickCandidates();
  }

  modal.style.display = 'flex';
  document.body.style.overflow = 'hidden';
}

function closeCreateModal() {
  const modal = document.getElementById('createModal');
  if (modal) modal.style.display = 'none';
  document.body.style.overflow = '';
}

function switchCreateType(type) {
  document.getElementById('createItemType').value = type;
  const tabQuick = document.getElementById('tabTypeQuick');
  const tabMovie = document.getElementById('tabTypeMovie');
  const tabSeries = document.getElementById('tabTypeSeries');
  const quickSection = document.getElementById('createQuickSection');
  const contentForm = document.getElementById('createContentForm');
  const movieSection = document.getElementById('createMovieSection');
  const seriesSection = document.getElementById('createSeriesSection');

  if (tabQuick) {
    tabQuick.classList.toggle('active', type === 'quick');
    tabQuick.setAttribute('aria-selected', type === 'quick');
  }
  if (tabMovie) {
    tabMovie.classList.toggle('active', type === 'movie');
    tabMovie.setAttribute('aria-selected', type === 'movie');
  }
  if (tabSeries) {
    tabSeries.classList.toggle('active', type === 'series');
    tabSeries.setAttribute('aria-selected', type === 'series');
  }

  if (type === 'quick') {
    if (quickSection) quickSection.style.display = 'block';
    if (contentForm) contentForm.style.display = 'none';
    loadQuickCandidates();
  } else {
    if (quickSection) quickSection.style.display = 'none';
    if (contentForm) contentForm.style.display = 'block';
    if (type === 'movie') {
      if (movieSection) movieSection.style.display = 'block';
      if (seriesSection) seriesSection.style.display = 'none';
    } else {
      if (movieSection) movieSection.style.display = 'none';
      if (seriesSection) seriesSection.style.display = 'block';
      renderSeasonsBuilder();
    }
  }
}

/* ================= 1-CLICK QUICK ADD CONTROLLER (< 30s) ================= */

let quickCandidatesData = { series: [], movies: [], folders: [] };
let activeQuickCandidatesList = [];

async function loadQuickCandidates() {
  const stats = document.getElementById('quickCandidatesStats');
  const grid = document.getElementById('quickCandidatesGrid');
  if (stats) stats.textContent = 'Scanning storage for detectable titles...';
  if (grid) grid.innerHTML = '<div style="color:#9ca3af; padding: 20px;">Scanning media storage...</div>';

  try {
    const res = await fetch('/api/quick_add/candidates');
    const data = await res.json();
    if (data.success) {
      quickCandidatesData = data;
      
      // Populate folder auto-detect dropdown in Series builder
      const folderSelect = document.getElementById('seriesFolderSelect');
      if (folderSelect && data.folders) {
        folderSelect.innerHTML = '<option value="">-- Choose series folder to auto-populate all seasons & episodes --</option>';
        data.folders.forEach(f => {
          const opt = document.createElement('option');
          opt.value = f.folder;
          opt.textContent = `📁 ${f.folder} (${f.count} videos)`;
          folderSelect.appendChild(opt);
        });
      }

      // Merge series and movies
      const all = [];
      (data.series || []).forEach(s => all.push({ ...s, type: 'series' }));
      (data.movies || []).forEach(m => all.push({ ...m, type: 'movie' }));
      activeQuickCandidatesList = all;
      renderQuickCandidates(activeQuickCandidatesList);
    }
  } catch (err) {
    console.error('Failed to load quick candidates:', err);
    if (stats) stats.textContent = 'Failed to load detected titles.';
  }
}

function renderQuickCandidates(items) {
  const stats = document.getElementById('quickCandidatesStats');
  const grid = document.getElementById('quickCandidatesGrid');
  if (!grid) return;

  const count = (items || []).length;
  if (stats) {
    stats.textContent = `⚡ Found ${count} ready-to-publish title${count === 1 ? '' : 's'} in your local storage. Click "+ Add in 1-Click" to publish instantly.`;
  }

  if (count === 0) {
    grid.innerHTML = '<div class="no-candidates-box" style="grid-column: 1 / -1; padding: 25px; text-align: center; color: #9ca3af;">No detected titles match your filter. You can also upload new media or use the custom creator tabs above.</div>';
    return;
  }

  grid.innerHTML = items.map(item => {
    const isSeries = item.type === 'series';
    const typeBadge = isSeries ? `📺 Series (${item.total_episodes || (item.seasons_count ? item.seasons_count + ' seasons' : 'Multiple')} eps)` : '🎬 Feature Movie';
    const qualityBadge = item.quality || '1080p HD';
    const poster = item.poster_url || '/static/img/default_poster.svg';
    const actionBtn = item.already_added
      ? `<button class="btn btn-secondary btn-sm" disabled style="opacity: 0.65; cursor: default;">✓ In Showcase</button>`
      : `<button class="btn btn-primary btn-sm btn-quick-add" onclick="quickImportItem('${item.type}', '${item.id}', this)">⚡ Add in 1-Click</button>`;

    return `
      <div class="quick-candidate-card ${item.already_added ? 'is-added' : ''}">
        <img class="quick-cand-poster" src="${poster}" alt="Poster for ${item.title || 'Untitled'}" onerror="this.onerror=null; this.src='/static/img/default_poster.svg'">
        <div class="quick-cand-info">
          <div class="quick-cand-tags">
            <span class="cand-tag cand-tag-type">${typeBadge}</span>
            <span class="cand-tag cand-tag-qual">${qualityBadge}</span>
          </div>
          <h4 class="quick-cand-title" title="${item.title}">${item.title}</h4>
          <span class="quick-cand-year">${item.year || '2026'} • <code>localhost/${item.slug}</code></span>
        </div>
        <div class="quick-cand-action">
          ${actionBtn}
        </div>
      </div>
    `;
  }).join('');
}

function filterQuickCandidates(query) {
  const q = (query || '').toLowerCase().trim();
  if (!q) {
    renderQuickCandidates(activeQuickCandidatesList);
    return;
  }
  const filtered = activeQuickCandidatesList.filter(it => 
    (it.title && it.title.toLowerCase().includes(q)) ||
    (it.slug && it.slug.toLowerCase().includes(q)) ||
    (it.year && it.year.toString().includes(q)) ||
    (it.type && it.type.toLowerCase().includes(q))
  );
  renderQuickCandidates(filtered);
}

async function quickImportItem(type, id, btn) {
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '⏳ Adding...';
  }
  try {
    const res = await fetch('/api/quick_add/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type, id })
    });
    const data = await res.json();
    if (data.success) {
      if (btn) {
        btn.className = 'btn btn-secondary btn-sm';
        btn.innerHTML = '✓ Published';
      }
      showToast(`⚡ Published "${data.entry ? data.entry.title : 'Title'}" to Home Page in < 1s!`);
      if (typeof loadLibrary === 'function') loadLibrary();
    } else {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = '⚡ Add in 1-Click';
      }
      showToast(data.error || 'Failed to add item');
    }
  } catch (err) {
    console.error('Quick import failed:', err);
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '⚡ Add in 1-Click';
    }
    showToast('Failed to add item');
  }
}

async function quickImportAll() {
  const confirmImport = confirm('Publish all detected movies and series to your Home Page now?');
  if (!confirmImport) return;

  const btn = document.querySelector('.btn-import-all');
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '⏳ Importing all...';
  }

  try {
    const res = await fetch('/api/quick_add/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ import_all: true })
    });
    const data = await res.json();
    if (data.success) {
      showToast(`⚡ Successfully published ${data.imported_count || 0} titles to Home Page in 1 second!`);
      if (typeof loadLibrary === 'function') loadLibrary();
      closeCreateModal();
    } else {
      showToast(data.error || 'Failed to import all titles');
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = '⚡ Publish All Detected Titles';
      }
    }
  } catch (err) {
    console.error('Import all failed:', err);
    showToast('Failed to import all titles');
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '⚡ Publish All Detected Titles';
    }
  }
}

async function handleSeriesFolderSelect(folderPath) {
  if (!folderPath) return;
  showToast('Analyzing folder structure...');
  try {
    const res = await fetch(`/api/quick_add/folder_episodes?folder=${encodeURIComponent(folderPath)}`);
    const data = await res.json();
    if (data.success && data.entry) {
      const entry = data.entry;
      document.getElementById('createTitle').value = entry.title || '';
      document.getElementById('createSlug').value = entry.slug || '';
      document.getElementById('slugPreviewText').textContent = entry.slug || 'series';
      document.getElementById('createYear').value = entry.year || '2026';
      if (entry.poster_url) {
        document.getElementById('createPosterUrl').value = entry.poster_url;
        document.getElementById('createPosterPreview').src = entry.poster_url;
      }
      builderSeasonsData = entry.seasons || { '1': [] };
      renderSeasonsBuilder();
      showToast(`⚡ Auto-detected ${data.episodes_found} episodes across ${Object.keys(entry.seasons).length} season(s)!`);
    } else {
      showToast(data.error || 'Could not parse episodes from this folder');
    }
  } catch (err) {
    console.error('Folder episodes fetch failed:', err);
    showToast('Failed to parse folder episodes');
  }
}

function handleTitleInput(val) {
  if (!isSlugManuallyEdited) {
    const slug = slugifyText(val);
    document.getElementById('createSlug').value = slug;
    document.getElementById('slugPreviewText').textContent = slug || 'your-title';
  }
}

function handleSlugInput(val) {
  isSlugManuallyEdited = true;
  const clean = slugifyText(val);
  document.getElementById('slugPreviewText').textContent = clean || 'your-title';
}

function slugifyText(text) {
  return (text || '')
    .toString()
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function handleMovieVideoSelect(val) {
  const select = document.getElementById('createVideoSelect');
  const opt = select.selectedOptions[0];
  if (opt) {
    const hint = document.getElementById('selectedVideoPathHint');
    if (hint) hint.textContent = `Linked File: ${opt.dataset.path}`;

    const titleInput = document.getElementById('createTitle');
    if (!titleInput.value.trim() && opt.dataset.title) {
      titleInput.value = opt.dataset.title;
      handleTitleInput(opt.dataset.title);
    }
    if (opt.dataset.poster) {
      const posterInput = document.getElementById('createPosterUrl');
      if (!posterInput.value.trim()) {
        posterInput.value = opt.dataset.poster;
        document.getElementById('createPosterPreview').src = opt.dataset.poster;
      }
    }
  }
}

function handlePosterUrlInput(val) {
  const preview = document.getElementById('createPosterPreview');
  if (preview) {
    preview.src = val.trim() || '/static/img/default_poster.svg';
  }
}

async function handlePosterFileSelect(e) {
  const file = e.target.files && e.target.files[0];
  if (!file) return;

  const formData = new FormData();
  formData.append('file', file);

  try {
    showToast('Uploading poster image...');
    const res = await fetch('/api/poster/upload', {
      method: 'POST',
      body: formData
    });
    const data = await res.json();
    if (data.success) {
      document.getElementById('createPosterUrl').value = data.poster_url;
      document.getElementById('createPosterPreview').src = data.poster_url;
      showToast('Poster uploaded successfully!');
    } else {
      showToast('Poster upload failed');
    }
  } catch (err) {
    showToast('Error uploading poster');
  }
}

/* Series Seasons & Episodes Builder */
function addSeasonToBuilder(sNum = null) {
  if (!sNum) {
    const existing = Object.keys(builderSeasonsData).map(k => parseInt(k)).filter(n => !isNaN(n));
    const nextNum = existing.length > 0 ? Math.max(...existing) + 1 : 1;
    sNum = String(nextNum);
  }
  if (!builderSeasonsData[sNum]) {
    builderSeasonsData[sNum] = [];
  }
  addEpisodeToSeason(sNum);
  renderSeasonsBuilder();
}

function addEpisodeToSeason(sNum, epData = null) {
  if (!builderSeasonsData[sNum]) builderSeasonsData[sNum] = [];
  const nextEpNum = builderSeasonsData[sNum].length + 1;
  const newEp = epData || {
    episode: nextEpNum,
    title: `Episode ${nextEpNum}`,
    video_id: availableVideosList.length > 0 ? availableVideosList[0].id : ''
  };
  builderSeasonsData[sNum].push(newEp);
  renderSeasonsBuilder();
}

function removeEpisodeFromBuilder(sNum, epIdx) {
  if (builderSeasonsData[sNum]) {
    builderSeasonsData[sNum].splice(epIdx, 1);
    builderSeasonsData[sNum].forEach((ep, i) => {
      ep.episode = i + 1;
    });
    renderSeasonsBuilder();
  }
}

function removeSeasonFromBuilder(sNum) {
  delete builderSeasonsData[sNum];
  if (Object.keys(builderSeasonsData).length === 0) {
    builderSeasonsData['1'] = [];
  }
  renderSeasonsBuilder();
}

function renderSeasonsBuilder() {
  const container = document.getElementById('seasonsBuilderList');
  if (!container) return;
  container.innerHTML = '';

  const seasonKeys = Object.keys(builderSeasonsData).sort((a, b) => parseInt(a) - parseInt(b));
  if (seasonKeys.length === 0) {
    builderSeasonsData['1'] = [];
    seasonKeys.push('1');
  }

  seasonKeys.forEach(sNum => {
    const episodes = builderSeasonsData[sNum] || [];
    const card = document.createElement('div');
    card.className = 'season-builder-card';

    let epRowsHtml = '';
    episodes.forEach((ep, idx) => {
      let optHtml = '';
      availableVideosList.forEach(v => {
        const isSel = v.id === ep.video_id ? 'selected' : '';
        optHtml += `<option value="${v.id}" ${isSel}>${v.rel_path} (${v.size || 'HD'})</option>`;
      });

      epRowsHtml += `
        <div class="episode-builder-row" data-snum="${sNum}" data-epidx="${idx}">
          <input type="number" class="form-control ep-input-num" value="${ep.episode}" min="1" style="text-align: center; font-weight: 700;" onchange="updateEpisodeField('${sNum}', ${idx}, 'episode', this.value)">
          <input type="text" class="form-control ep-input-title" value="${ep.title || ''}" placeholder="Episode Title" onchange="updateEpisodeField('${sNum}', ${idx}, 'title', this.value)">
          <select class="form-control ep-select-video" onchange="updateEpisodeField('${sNum}', ${idx}, 'video_id', this.value)">
            ${optHtml || '<option value="">-- No videos available --</option>'}
          </select>
          <button type="button" class="btn-remove-row" onclick="removeEpisodeFromBuilder('${sNum}', ${idx})" title="Remove Episode">
            <svg class="n-icon" style="width: 16px; height: 16px;"><use href="#n-times"></use></svg>
          </button>
        </div>
      `;
    });

    card.innerHTML = `
      <div class="season-builder-header">
        <span class="season-title-pill">Season ${sNum} (${episodes.length} Episodes)</span>
        <div>
          <button type="button" class="btn btn-secondary btn-sm" onclick="addEpisodeToSeason('${sNum}')" style="margin-right: 6px;">
            <svg class="n-icon"><use href="#n-plus"></use></svg> Add Ep
          </button>
          <button type="button" class="btn-remove-row" onclick="removeSeasonFromBuilder('${sNum}')" title="Delete Season">
            <svg class="n-icon"><use href="#n-times"></use></svg>
          </button>
        </div>
      </div>
      <div class="episodes-container">
        ${epRowsHtml || '<p style="color:#6b7280; font-size:0.85rem; padding: 8px;">No episodes yet in Season ' + sNum + '. Click "+ Add Ep".</p>'}
      </div>
    `;

    container.appendChild(card);
  });
}

function updateEpisodeField(sNum, epIdx, field, val) {
  if (builderSeasonsData[sNum] && builderSeasonsData[sNum][epIdx]) {
    builderSeasonsData[sNum][epIdx][field] = field === 'episode' ? parseInt(val) || (epIdx + 1) : val;
  }
}

async function handleCreateSubmit(e) {
  e.preventDefault();
  const btn = document.getElementById('btnSaveShowcase');
  btn.disabled = true;
  btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Publishing...';

  const itemId = document.getElementById('createItemId').value;
  const itemType = document.getElementById('createItemType').value;
  const title = document.getElementById('createTitle').value.trim();
  const slug = slugifyText(document.getElementById('createSlug').value || title);
  const year = document.getElementById('createYear').value.trim();
  const description = document.getElementById('createDesc').value.trim();
  const posterUrl = document.getElementById('createPosterUrl').value.trim();
  const tagsStr = document.getElementById('createTags').value.trim();
  const tags = tagsStr ? tagsStr.split(',').map(t => t.trim()).filter(Boolean) : [];

  const payload = {
    id: itemId || undefined,
    type: itemType,
    title: title,
    slug: slug,
    year: year,
    description: description,
    poster_url: posterUrl,
    tags: tags
  };

  if (itemType === 'movie') {
    const videoSelect = document.getElementById('createVideoSelect');
    payload.video_id = videoSelect.value;
    if (!payload.video_id) {
      showToast('⚠️ Please select a video file for this movie');
      btn.disabled = false;
      btn.innerHTML = '<svg class="n-icon"><use href="#n-check"></use></svg> Publish to Home Page';
      return;
    }
  } else {
    payload.seasons = builderSeasonsData;
  }

  try {
    const res = await fetch('/api/showcase/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (data.success) {
      closeCreateModal();
      mediaCatalog = data.catalog;
      window.mediaCatalog = mediaCatalog;
      renderUI();
      renderTagFilterBar();
      showToast(`🎬 "${title}" published! Live at localhost/${slug}`);
    } else {
      showToast(`Error: ${data.error || 'Failed to save'}`);
    }
  } catch (err) {
    showToast('Failed to connect to server');
  } finally {
    btn.disabled = false;
    btn.innerHTML = '<svg class="n-icon"><use href="#n-check"></use></svg> Publish to Home Page';
  }
}

function editShowcaseItem(id) {
  const showcase = (mediaCatalog && mediaCatalog.showcase) || [];
  const found = showcase.find(it => it.id === id);
  if (found) {
    openCreateModal(found);
  } else {
    showToast('Item not found');
  }
}

async function deleteShowcaseItem(id, title) {
  if (!confirm(`Are you sure you want to remove "${title}" from your Home Page? (The actual file in storage will NOT be deleted).`)) {
    return;
  }
  try {
    const res = await fetch('/api/showcase/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: id })
    });
    const data = await res.json();
    if (data.success) {
      mediaCatalog = data.catalog;
      window.mediaCatalog = mediaCatalog;
      renderUI();
      renderTagFilterBar();
      showToast(`Removed "${title}" from Home Page`);
    } else {
      showToast('Failed to delete item');
    }
  } catch (e) {
    showToast('Error removing item');
  }
}

/* ================= CHUNKED UPLOAD MODULE ================= */
let currentUploadedVideo = null;

function openUploadModal() {
  resetUploadForm();
  const modal = document.getElementById('uploadModal');
  if (modal) modal.style.display = 'flex';
  document.body.style.overflow = 'hidden';
}

function closeUploadModal() {
  const modal = document.getElementById('uploadModal');
  if (modal) modal.style.display = 'none';
  document.body.style.overflow = '';
}

function resetUploadForm() {
  selectedUploadFile = null;
  currentUploadedVideo = null;
  document.getElementById('uploadFileInput').value = '';
  document.getElementById('uploadDropzone').style.display = 'block';
  document.getElementById('dropzoneHeading').textContent = 'Drag & drop video or image file here';
  document.getElementById('uploadProgressBox').style.display = 'none';
  document.getElementById('uploadCompleteCard').style.display = 'none';
  document.getElementById('btnStartUpload').disabled = true;
  document.getElementById('btnStartUpload').style.display = 'inline-block';
}

function handleUploadFileSelect(e) {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  selectedUploadFile = file;

  const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
  document.getElementById('dropzoneHeading').textContent = `Selected: ${file.name} (${sizeMb} MB)`;
  document.getElementById('btnStartUpload').disabled = false;
}

// Drag & drop listeners
const dropzone = document.getElementById('uploadDropzone');
if (dropzone) {
  ['dragenter', 'dragover'].forEach(name => {
    dropzone.addEventListener(name, (e) => {
      e.preventDefault();
      e.stopPropagation();
      dropzone.classList.add('drag-active');
    });
  });
  ['dragleave', 'drop'].forEach(name => {
    dropzone.addEventListener(name, (e) => {
      e.preventDefault();
      e.stopPropagation();
      dropzone.classList.remove('drag-active');
    });
  });
  dropzone.addEventListener('drop', (e) => {
    const file = e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) {
      selectedUploadFile = file;
      const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
      document.getElementById('dropzoneHeading').textContent = `Selected: ${file.name} (${sizeMb} MB)`;
      document.getElementById('btnStartUpload').disabled = false;
    }
  });
}

async function startChunkedUpload() {
  if (!selectedUploadFile) return;

  const file = selectedUploadFile;
  const targetDir = document.getElementById('uploadTargetSubfolder').value;
  const btn = document.getElementById('btnStartUpload');
  btn.disabled = true;
  btn.textContent = 'Uploading...';

  document.getElementById('uploadDropzone').style.display = 'none';
  document.getElementById('uploadProgressBox').style.display = 'block';
  document.getElementById('uploadingFileName').textContent = file.name;

  const chunkSize = 2 * 1024 * 1024; // 2MB chunk
  const totalChunks = Math.ceil(file.size / chunkSize);
  let chunkIndex = 0;
  const startTime = Date.now();

  for (let offset = 0; offset < file.size; offset += chunkSize) {
    const chunk = file.slice(offset, offset + chunkSize);
    const formData = new FormData();
    formData.append('file', chunk);
    formData.append('filename', file.name);
    formData.append('chunk_index', chunkIndex);
    formData.append('total_chunks', totalChunks);
    formData.append('target_dir', targetDir);

    try {
      const res = await fetch('/api/fs/upload', {
        method: 'POST',
        body: formData
      });
      const data = await res.json();
      if (!data.success) {
        showToast(`Upload error: ${data.error || 'Failed chunk'}`);
        btn.disabled = false;
        btn.textContent = 'Resume Upload';
        return;
      }

      chunkIndex++;
      const uploadedBytes = Math.min(offset + chunkSize, file.size);
      const pct = Math.round((uploadedBytes / file.size) * 100);
      document.getElementById('uploadProgressBarFill').style.width = `${pct}%`;
      document.getElementById('uploadingPct').textContent = `${pct}%`;

      const mbDone = (uploadedBytes / (1024 * 1024)).toFixed(1);
      const mbTotal = (file.size / (1024 * 1024)).toFixed(1);
      document.getElementById('uploadBytesText').textContent = `${mbDone} MB / ${mbTotal} MB`;

      const elapsedSec = (Date.now() - startTime) / 1000;
      const speedMb = elapsedSec > 0 ? ((uploadedBytes / (1024 * 1024)) / elapsedSec).toFixed(1) : '0';
      document.getElementById('uploadSpeedText').textContent = `${speedMb} MB/s`;

      if (data.completed) {
        document.getElementById('uploadProgressBox').style.display = 'none';
        document.getElementById('uploadCompleteCard').style.display = 'block';
        document.getElementById('uploadedFileDest').textContent = `Saved to ${data.path}`;
        document.getElementById('btnStartUpload').style.display = 'none';

        currentUploadedVideo = data.video || {
          id: '',
          title: file.name.replace(/\.[^/.]+$/, ''),
          filename: file.name
        };
        showToast('🎉 File uploaded and scanned successfully!');
        loadLibrary();
      }
    } catch (e) {
      console.error('Upload exception:', e);
      showToast('Network error during upload');
      btn.disabled = false;
      btn.textContent = 'Retry Upload';
      return;
    }
  }
}

function createFromUploadedVideo() {
  if (!currentUploadedVideo) return;
  closeUploadModal();

  const titleGuess = (currentUploadedVideo.title || currentUploadedVideo.filename || '')
    .replace(/\.[^/.]+$/, '')
    .replace(/[._-]+/g, ' ')
    .trim();

  openCreateModal({
    type: 'movie',
    title: titleGuess,
    slug: slugifyText(titleGuess),
    video_id: currentUploadedVideo.id || '',
    poster_url: currentUploadedVideo.poster_url || ''
  });
}

window.openCreateModal = openCreateModal;
window.closeCreateModal = closeCreateModal;
window.switchCreateType = switchCreateType;
window.handleTitleInput = handleTitleInput;
window.handleSlugInput = handleSlugInput;
window.handlePosterFileSelect = handlePosterFileSelect;
window.handlePosterUrlInput = handlePosterUrlInput;
window.handleMovieVideoSelect = handleMovieVideoSelect;
window.filterAvailableVideos = filterAvailableVideos;
window.addSeasonToBuilder = addSeasonToBuilder;
window.addEpisodeToSeason = addEpisodeToSeason;
window.removeEpisodeFromBuilder = removeEpisodeFromBuilder;
window.removeSeasonFromBuilder = removeSeasonFromBuilder;
window.updateEpisodeField = updateEpisodeField;
window.handleCreateSubmit = handleCreateSubmit;
window.editShowcaseItem = editShowcaseItem;
window.deleteShowcaseItem = deleteShowcaseItem;
window.openUploadModal = openUploadModal;
window.closeUploadModal = closeUploadModal;
window.handleUploadFileSelect = handleUploadFileSelect;
window.startChunkedUpload = startChunkedUpload;
window.createFromUploadedVideo = createFromUploadedVideo;
window.resetUploadForm = resetUploadForm;
window.loadQuickCandidates = loadQuickCandidates;
window.filterQuickCandidates = filterQuickCandidates;
window.quickImportItem = quickImportItem;
window.quickImportAll = quickImportAll;
window.handleSeriesFolderSelect = handleSeriesFolderSelect;
window.toggleUploadButtonState = toggleUploadButtonState;
window.openPrivacyModal = openPrivacyModal;
window.closePrivacyModal = closePrivacyModal;
window.openTermsModal = openTermsModal;
window.closeTermsModal = closeTermsModal;
window.openRefundModal = openRefundModal;
window.closeRefundModal = closeRefundModal;
window.openCookieModal = openCookieModal;
window.closeCookieModal = closeCookieModal;
window.openShortcutsModal = openShortcutsModal;
window.closeShortcutsModal = closeShortcutsModal;
window.openDataDeletionModal = openDataDeletionModal;
window.closeDataDeletionModal = closeDataDeletionModal;
window.purgeAllLocalData = purgeAllLocalData;
window.confirmPurgeAllData = confirmPurgeAllData;


