/**
 * NIRA.TV - DEDICATED WATCH CONTROLLER POWERED BY VIDEO.JS (videojs.org)
 * Features:
 * - Fluid Responsive HTML5 Playback Engine
 * - Custom Video.js Quality Selector (Stream, 4k, 1080p, 720p, 420p)
 * - Probed Audio Streams Selector & Subtitle TextTracks
 * - Custom Skip -10s / +10s Buttons
 * - Native Fullscreen with Screen-Locking
 * - Resume Bookmarking & Keyboard Hotkeys
 */

class NiraVideoJSController {
  constructor() {
    this.videoData = window.INITIAL_VIDEO || {};
    this.seriesData = window.INITIAL_SERIES || null;
    this.playlist = window.INITIAL_PLAYLIST || [this.videoData];
    this.playlistIndex = this.playlist.findIndex(v => v.id === this.videoData.id);

    this.currentQuality = localStorage.getItem('nira_stream_quality') || 'direct';
    this.selectedAudioTrack = 0;
    this.mediaTracks = null;

    this.initPlayer();
  }

  initPlayer() {
    const self = this;

    // Check if videojs is available
    if (typeof videojs === 'undefined') {
      console.error('Video.js not loaded!');
      return;
    }

    // Initialize Video.js
    this.player = videojs('niraVideoPlayer', {
      fluid: true,
      playbackRates: [0.5, 0.75, 1, 1.25, 1.5, 2],
      responsive: true,
      controlBar: {
        children: [
          'playToggle',
          'volumePanel',
          'currentTimeDisplay',
          'timeDivider',
          'durationDisplay',
          'progressControl',
          'customControlSpacer',
          'playbackRateMenuButton',
          'subsCapsButton',
          'fullscreenToggle'
        ]
      }
    });

    this.player.ready(() => {
      self.setupCustomControls();
      self.fetchMediaTracks();
      self.initResumeCheck();
      self.initSeasonTabs();
      self.initHotkeys();
      self.initFullscreenHandling();
      self.initContinueWatchingSync();
    });
  }

  setupCustomControls() {
    const controlBar = this.player.controlBar.el();
    const spacer = this.player.controlBar.customControlSpacer?.el();
    const rateBtn = this.player.controlBar.playbackRateMenuButton?.el();
    const fullscreenToggle = this.player.controlBar.fullscreenToggle?.el();

    // 1. Add Skip Backward 10s Button
    const skipBackBtn = document.createElement('button');
    skipBackBtn.className = 'vjs-control vjs-button vjs-skip-control';
    skipBackBtn.title = 'Skip Backward 10s (Left Arrow)';
    skipBackBtn.innerHTML = `
      <svg class="n-icon"><use href="#n-skip-back"></use></svg>
    `;
    skipBackBtn.onclick = () => {
      this.player.currentTime(Math.max(0, this.player.currentTime() - 10));
      showToast('⏪ -10s');
    };

    // 2. Add Skip Forward 10s Button
    const skipFwdBtn = document.createElement('button');
    skipFwdBtn.className = 'vjs-control vjs-button vjs-skip-control';
    skipFwdBtn.title = 'Skip Forward 10s (Right Arrow)';
    skipFwdBtn.innerHTML = `
      <svg class="n-icon"><use href="#n-skip-forward"></use></svg>
    `;
    skipFwdBtn.onclick = () => {
      this.player.currentTime(Math.min(this.player.duration(), this.player.currentTime() + 10));
      showToast('⏩ +10s');
    };

    // Insert skip buttons next to Play button on the left
    const playToggleEl = this.player.controlBar.playToggle?.el();
    if (playToggleEl && playToggleEl.parentNode) {
      playToggleEl.parentNode.insertBefore(skipBackBtn, playToggleEl.nextSibling);
      playToggleEl.parentNode.insertBefore(skipFwdBtn, skipBackBtn.nextSibling);
    }

    // 3. Add Quality Selector Component
    const qualityContainer = document.createElement('div');
    qualityContainer.className = 'vjs-nira-dropdown';
    qualityContainer.innerHTML = `
      <button class="vjs-dropdown-trigger" id="vjsQualityBtn" title="Streaming Quality">
        <svg class="n-icon" style="width: 14px; height: 14px;"><use href="#n-bolt"></use></svg>
        <span id="vjsQualityLabel">${this.formatQualityLabel(this.currentQuality)}</span>
      </button>
      <div class="vjs-dropdown-content" id="vjsQualityMenu">
        <div class="vjs-dropdown-item ${this.currentQuality === 'direct' ? 'active' : ''}" data-quality="direct">⚡ Stream (Direct Master)</div>
        <div class="vjs-dropdown-item ${this.currentQuality === '4k' ? 'active' : ''}" data-quality="4k">🌟 4K (2160p UHD)</div>
        <div class="vjs-dropdown-item ${this.currentQuality === '1080p' ? 'active' : ''}" data-quality="1080p">💎 1080p FHD</div>
        <div class="vjs-dropdown-item ${this.currentQuality === '720p' ? 'active' : ''}" data-quality="720p">⚡ 720p HD (Data Saver)</div>
        <div class="vjs-dropdown-item ${this.currentQuality === '420p' ? 'active' : ''}" data-quality="420p">📉 420p SD (Mobile Saver)</div>
      </div>
    `;

    const qualityBtn = qualityContainer.querySelector('#vjsQualityBtn');
    const qualityMenu = qualityContainer.querySelector('#vjsQualityMenu');

    qualityBtn.onclick = (e) => {
      e.stopPropagation();
      this.closeDropdowns();
      qualityMenu.classList.toggle('show');
    };

    qualityContainer.querySelectorAll('.vjs-dropdown-item').forEach(item => {
      item.onclick = (e) => {
        e.stopPropagation();
        const q = item.dataset.quality;
        this.setQuality(q);
        qualityMenu.classList.remove('show');
      };
    });

    // 4. Add Audio Tracks Selector Component
    const audioContainer = document.createElement('div');
    audioContainer.className = 'vjs-nira-dropdown';
    audioContainer.innerHTML = `
      <button class="vjs-dropdown-trigger" id="vjsAudioBtn" title="Audio Tracks in File">
        <svg class="n-icon" style="width: 14px; height: 14px;"><use href="#n-vol-up"></use></svg>
        <span id="vjsAudioLabel">Audio</span>
      </button>
      <div class="vjs-dropdown-content" id="vjsAudioMenu">
        <div class="vjs-dropdown-item active" data-track="0">Default Audio</div>
      </div>
    `;

    const audioBtn = audioContainer.querySelector('#vjsAudioBtn');
    const audioMenu = audioContainer.querySelector('#vjsAudioMenu');

    audioBtn.onclick = (e) => {
      e.stopPropagation();
      this.closeDropdowns();
      audioMenu.classList.toggle('show');
    };

    this.audioMenu = audioMenu;

    // 5. Add Next Episode Button if playlist has more items
    let nextBtn = null;
    if (this.playlistIndex >= 0 && this.playlistIndex < this.playlist.length - 1) {
      nextBtn = document.createElement('button');
      nextBtn.className = 'vjs-control vjs-button vjs-skip-control';
      nextBtn.title = 'Next Episode';
      nextBtn.innerHTML = `<svg class="n-icon"><use href="#n-next"></use></svg>`;
      nextBtn.onclick = () => {
        const nextEp = this.playlist[this.playlistIndex + 1];
        window.location.href = `/watch/${nextEp.id}`;
      };
    }

    // Insert Right Group items before Rate Button or Fullscreen Toggle
    const targetRightAnchor = rateBtn || fullscreenToggle;
    if (targetRightAnchor && targetRightAnchor.parentNode) {
      if (nextBtn) targetRightAnchor.parentNode.insertBefore(nextBtn, targetRightAnchor);
      targetRightAnchor.parentNode.insertBefore(qualityContainer, targetRightAnchor);
      targetRightAnchor.parentNode.insertBefore(audioContainer, targetRightAnchor);
    } else {
      if (nextBtn) controlBar.appendChild(nextBtn);
      controlBar.appendChild(qualityContainer);
      controlBar.appendChild(audioContainer);
    }

    // Close dropdowns on outside click
    document.addEventListener('click', () => this.closeDropdowns());
  }

  closeDropdowns() {
    document.querySelectorAll('.vjs-dropdown-content').forEach(el => el.classList.remove('show'));
  }

  setQuality(quality) {
    if (this.currentQuality === quality && this.player.src()) return;
    this.currentQuality = quality;
    localStorage.setItem('nira_stream_quality', quality);

    const qLabel = document.getElementById('vjsQualityLabel');
    if (qLabel) qLabel.textContent = this.formatQualityLabel(quality);

    document.querySelectorAll('#vjsQualityMenu .vjs-dropdown-item').forEach(item => {
      item.classList.toggle('active', item.dataset.quality === quality);
    });

    const currentPos = this.player.currentTime() || 0;
    const wasPlaying = !this.player.paused();

    this.player.src({
      src: `${this.videoData.stream_url}?quality=${quality}&audio_track=${this.selectedAudioTrack}&start=${Math.floor(currentPos)}`,
      type: 'video/mp4'
    });

    this.player.currentTime(currentPos);

    if (wasPlaying) {
      this.player.play().catch(() => {});
    }

    showToast(`⚡ Quality: ${this.formatQualityLabel(quality)}`);
  }

  async fetchMediaTracks() {
    if (!this.videoData || !this.videoData.id) return;
    try {
      const res = await fetch(`/api/media_tracks/${this.videoData.id}`);
      const data = await res.json();
      if (!data.success) return;

      this.mediaTracks = data;

      // Populate Audio Tracks
      if (this.audioMenu && data.audio_tracks && data.audio_tracks.length > 0) {
        this.audioMenu.innerHTML = '';
        data.audio_tracks.forEach((track, idx) => {
          const item = document.createElement('div');
          item.className = `vjs-dropdown-item ${idx === this.selectedAudioTrack ? 'active' : ''}`;
          item.textContent = track.label;
          item.onclick = (e) => {
            e.stopPropagation();
            this.setAudioTrack(track.index, track.label);
            this.audioMenu.classList.remove('show');
          };
          this.audioMenu.appendChild(item);
        });
      }

      // Populate Subtitle Text Tracks into Video.js
      if (data.subtitle_tracks && data.subtitle_tracks.length > 0) {
        data.subtitle_tracks.forEach(sub => {
          this.player.addRemoteTextTrack({
            kind: 'subtitles',
            src: sub.url,
            srclang: 'en',
            label: sub.label,
            default: false
          }, false);
        });
      }
    } catch (e) {
      console.warn("Failed to fetch tracks:", e);
    }
  }

  setAudioTrack(index, label) {
    this.selectedAudioTrack = index;
    if (this.audioMenu) {
      this.audioMenu.querySelectorAll('.vjs-dropdown-item').forEach((item, idx) => {
        item.classList.toggle('active', idx === index);
      });
    }

    const currentPos = this.player.currentTime() || 0;
    const wasPlaying = !this.player.paused();

    this.player.src({
      src: `${this.videoData.stream_url}?quality=${this.currentQuality}&audio_track=${index}&start=${Math.floor(currentPos)}`,
      type: 'video/mp4'
    });

    this.player.currentTime(currentPos);

    if (wasPlaying) {
      this.player.play().catch(() => {});
    }

    showToast(`🔊 Audio: ${label}`);
  }

  initResumeCheck() {
    const resumeToast = document.getElementById('resumeToast');
    const resumeTimeDisplay = document.getElementById('resumeTimeDisplay');
    const btnResumeYes = document.getElementById('btnResumeYes');
    const btnResumeNo = document.getElementById('btnResumeNo');

    const savedTime = this.getSavedPosition(this.videoData.id);

    if (savedTime && savedTime > 10) {
      if (resumeTimeDisplay) resumeTimeDisplay.textContent = this.formatTime(savedTime);
      if (resumeToast) resumeToast.style.display = 'flex';

      if (btnResumeYes) {
        btnResumeYes.onclick = () => {
          if (resumeToast) resumeToast.style.display = 'none';
          this.player.currentTime(savedTime);
          this.player.play();
        };
      }

      if (btnResumeNo) {
        btnResumeNo.onclick = () => {
          if (resumeToast) resumeToast.style.display = 'none';
          this.player.currentTime(0);
          this.player.play();
        };
      }

      setTimeout(() => {
        if (resumeToast && resumeToast.style.display === 'flex') {
          resumeToast.style.display = 'none';
        }
      }, 8000);
    } else {
      if (resumeToast) resumeToast.style.display = 'none';
      this.player.play().catch(e => console.log('Autoplay deferred:', e));
    }
  }

  initFullscreenHandling() {
    this.player.on('fullscreenchange', () => {
      const isFs = this.player.isFullscreen();
      document.body.classList.toggle('vjs-fullscreen-active', isFs);
    });
  }

  initContinueWatchingSync() {
    this.player.on('timeupdate', () => {
      const cur = this.player.currentTime();
      if (Math.floor(cur) % 4 === 0) {
        this.saveCurrentPosition();
      }
    });

    this.player.on('ended', () => {
      this.saveCurrentPosition(true);
      if (this.playlistIndex >= 0 && this.playlistIndex < this.playlist.length - 1) {
        const nextEp = this.playlist[this.playlistIndex + 1];
        window.location.href = `/watch/${nextEp.id}`;
      }
    });
  }

  saveCurrentPosition(completed = false) {
    if (!this.videoData || !this.player) return;
    const dur = this.player.duration();
    if (!dur) return;

    const time = completed ? 0 : this.player.currentTime();
    const pct = completed ? 100 : (time / dur) * 100;

    let list = JSON.parse(localStorage.getItem('nira_continue_watching') || '[]');
    list = list.filter(item => item.id !== this.videoData.id);

    if (!completed && pct > 2 && pct < 95) {
      list.unshift({
        id: this.videoData.id,
        title: this.videoData.title,
        video: this.videoData,
        time: time,
        duration: dur,
        progressPercent: pct,
        updatedAt: Date.now()
      });
    }

    localStorage.setItem('nira_continue_watching', JSON.stringify(list.slice(0, 15)));
  }

  getSavedPosition(videoId) {
    const list = JSON.parse(localStorage.getItem('nira_continue_watching') || '[]');
    const item = list.find(i => i.id === videoId);
    return item ? item.time : null;
  }

  initHotkeys() {
    window.addEventListener('keydown', (e) => {
      // Don't intercept if typing in an input
      if (['input', 'textarea'].includes(document.activeElement.tagName.toLowerCase())) return;

      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
        e.preventDefault();
      }

      switch (e.code) {
        case 'Space':
        case 'KeyK':
          if (this.player.paused()) {
            this.player.play();
          } else {
            this.player.pause();
          }
          break;
        case 'KeyF':
          if (this.player.isFullscreen()) {
            this.player.exitFullscreen();
          } else {
            this.player.requestFullscreen();
          }
          break;
        case 'KeyM':
          this.player.muted(!this.player.muted());
          showToast(this.player.muted() ? '🔇 Muted' : '🔊 Unmuted');
          break;
        case 'ArrowLeft':
          this.player.currentTime(Math.max(0, this.player.currentTime() - 10));
          showToast('⏪ -10s');
          break;
        case 'ArrowRight':
          this.player.currentTime(Math.min(this.player.duration(), this.player.currentTime() + 10));
          showToast('⏩ +10s');
          break;
        case 'ArrowUp':
          this.player.volume(Math.min(1, this.player.volume() + 0.1));
          showToast(`🔊 Volume ${Math.round(this.player.volume() * 100)}%`);
          break;
        case 'ArrowDown':
          this.player.volume(Math.max(0, this.player.volume() - 0.1));
          showToast(`🔉 Volume ${Math.round(this.player.volume() * 100)}%`);
          break;
        case 'Escape':
          if (!this.player.isFullscreen()) {
            window.location.href = '/';
          }
          break;
      }
    });
  }

  initSeasonTabs() {
    const tabs = document.querySelectorAll('#watchSeasonTabs .season-tab-btn');
    if (!tabs || tabs.length === 0) return;

    tabs.forEach(tab => {
      tab.addEventListener('click', () => {
        tabs.forEach(t => t.classList.remove('active'));
        tab.classList.add('active');

        const seasonNum = tab.dataset.season;
        const seasons = this.seriesData?.seasons || {};
        const epList = seasons[seasonNum] || this.playlist;
        this.renderEpisodesList(epList);
      });
    });
  }

  renderEpisodesList(episodes) {
    const grid = document.getElementById('watchEpisodesGrid');
    if (!grid) return;
    grid.innerHTML = '';

    episodes.forEach((ep, idx) => {
      const isPlaying = ep.id === this.videoData.id;
      const card = document.createElement('a');
      card.href = `/watch/${ep.id}`;
      card.className = `episode-row-card ${isPlaying ? 'active-playing' : ''}`;
      card.innerHTML = `
        <div class="ep-row-left">
          <div class="ep-num-pill">${ep.episode_label || (idx + 1)}</div>
          <div class="ep-text-meta">
            <div class="ep-row-title">${ep.title}</div>
            <div class="ep-row-sub">${ep.quality || 'HD'} • ${ep.audio || '5.1'} • ${ep.size || ''}</div>
          </div>
        </div>
        <div class="ep-row-right">
          <span class="ep-action-btn">
            ${isPlaying ? '<span class="badge-playing">▶ Now Playing</span>' : '<svg class="n-icon"><use href="#n-play"></use></svg> Play'}
          </span>
        </div>
      `;
      grid.appendChild(card);
    });
  }

  formatQualityLabel(q) {
    const labels = {
      'direct': 'Stream',
      '4k': '4K',
      '1080p': '1080p',
      '720p': '720p',
      '420p': '420p'
    };
    return labels[q] || 'Stream';
  }

  formatTime(seconds) {
    if (isNaN(seconds)) return "00:00";
    const s = Math.floor(seconds);
    const hrs = Math.floor(s / 3600);
    const mins = Math.floor((s % 3600) / 60);
    const secs = s % 60;
    if (hrs > 0) {
      return `${hrs}:${mins < 10 ? '0' : ''}${mins}:${secs < 10 ? '0' : ''}${secs}`;
    }
    return `${mins < 10 ? '0' : ''}${mins}:${secs < 10 ? '0' : ''}${secs}`;
  }
}

// Global Toast
function showToast(message) {
  let container = document.getElementById('toastContainer');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toastContainer';
    container.className = 'toast-container';
    document.body.appendChild(container);
  }

  const toast = document.createElement('div');
  toast.className = 'toast-msg';
  toast.textContent = message;
  container.appendChild(toast);

  setTimeout(() => {
    toast.classList.add('fade-out');
    setTimeout(() => toast.remove(), 400);
  }, 2600);
}

document.addEventListener('DOMContentLoaded', () => {
  window.niraWatch = new NiraVideoJSController();
});
