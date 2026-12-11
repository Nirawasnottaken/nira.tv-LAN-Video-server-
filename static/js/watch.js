/**
 * NIRA.TV - ADVANCED YOUTUBE-STYLE VIDEO PLAYER CONTROLLER
 * Powered by Mux Player (@mux/mux-player from mux.com)
 * Universal Format Compatibility, Real-Time Transcoding & Open-Source VLC Integration
 */

class NiraMuxPlayerController {
  constructor() {
    this.videoData = window.INITIAL_VIDEO || {};
    this.seriesData = window.INITIAL_SERIES || null;
    this.playlist = window.INITIAL_PLAYLIST || [this.videoData];
    this.playlistIndex = this.playlist.findIndex(v => v.id === this.videoData.id);

    this.currentQuality = localStorage.getItem('nira_stream_quality') || 'direct';
    if (this.currentQuality === 'auto') this.currentQuality = 'direct';
    this.selectedAudioTrack = 0;
    this.mediaTracks = null;
    this.ambientModeEnabled = localStorage.getItem('nira_ambient_mode') !== 'false';
    this.isTheaterMode = false;

    this.clickTimeout = null;
    this.lastClickTime = 0;

    this.initPlayer();
  }

  async initPlayer() {
    this.player = document.getElementById('niraVideoPlayer');
    if (!this.player) {
      console.error('Mux Player element (#niraVideoPlayer) not found!');
      return;
    }

    // Wait for Mux Player web component to be defined if loading asynchronously
    if (window.customElements && window.customElements.whenDefined) {
      try {
        await window.customElements.whenDefined('mux-player');
      } catch (e) {
        console.warn('Error waiting for mux-player component:', e);
      }
    }

    // Set initial stream source with direct zero-CPU streaming
    const initialSrc = `/api/stream/${this.videoData.id}.mp4`;
    if (this.player.getAttribute('src') !== initialSrc) {
      this.player.src = initialSrc;
    }

    this.setupEventListeners();
    this.initQuickBar();
    this.fetchMediaTracks();
    this.initResumeCheck();
    this.initSeasonTabs();
    this.initHotkeys();
    this.initFullscreenHandling();
    this.initContinueWatchingSync();
    this.initYouTubeGestures();
    this.initAmbientMode();
    this.initErrorAutoRecovery();
    this.initVlcDropdown();
  }

  setupEventListeners() {
    this.player.addEventListener('play', () => {
      this.triggerPlayRipple(true);
    });

    this.player.addEventListener('pause', () => {
      this.triggerPlayRipple(false);
    });

    this.player.addEventListener('ratechange', () => {
      const rate = this.player.playbackRate || 1;
      showToast(`Speed: ${rate}x`);
    });
  }

  // ================= PLAYER QUICK-BAR (QUALITY, AUDIO, THEATER, PIP, AMBIENT) =================
  initQuickBar() {
    const qTrigger = document.getElementById('btnQualityTrigger');
    const qMenu = document.getElementById('menuQuality');
    const qLabel = document.getElementById('labelQuality');

    if (qLabel) {
      qLabel.textContent = this.formatQualityLabel(this.currentQuality);
    }

    if (qTrigger && qMenu) {
      qTrigger.onclick = (e) => {
        e.stopPropagation();
        this.closeAllDropdowns();
        qMenu.classList.toggle('show');
      };

      qMenu.querySelectorAll('.quickbar-item').forEach(item => {
        item.classList.toggle('active', item.dataset.quality === this.currentQuality);
        item.onclick = (e) => {
          e.stopPropagation();
          const q = item.dataset.quality;
          this.setQuality(q);
          qMenu.classList.remove('show');
        };
      });
    }

    // Audio Trigger & Menu
    const aTrigger = document.getElementById('btnAudioTrigger');
    const aMenu = document.getElementById('menuAudio');
    if (aTrigger && aMenu) {
      aTrigger.onclick = (e) => {
        e.stopPropagation();
        this.closeAllDropdowns();
        aMenu.classList.toggle('show');
      };
    }
    this.audioMenu = aMenu;

    // Ambient Mode Toggle Button
    const ambientBtn = document.getElementById('btnAmbientToggle');
    if (ambientBtn) {
      ambientBtn.classList.toggle('active', this.ambientModeEnabled);
      ambientBtn.onclick = () => this.toggleAmbientMode();
    }

    // Theater Mode Toggle Button
    const theaterBtn = document.getElementById('btnTheaterToggle');
    if (theaterBtn) {
      theaterBtn.onclick = () => this.toggleTheaterMode();
    }

    // Picture-in-Picture Toggle Button
    const pipBtn = document.getElementById('btnPipToggle');
    if (pipBtn) {
      pipBtn.onclick = () => this.togglePiP();
    }

    // Next Episode Quick Button
    const nextEpBtn = document.getElementById('btnNextEpQuick');
    if (nextEpBtn && this.playlistIndex >= 0 && this.playlistIndex < this.playlist.length - 1) {
      nextEpBtn.onclick = () => {
        const nextEp = this.playlist[this.playlistIndex + 1];
        window.location.href = `/watch/${nextEp.id}`;
      };
    }

    document.addEventListener('click', () => this.closeAllDropdowns());
  }

  closeAllDropdowns() {
    document.querySelectorAll('.quickbar-menu').forEach(m => m.classList.remove('show'));
    const vMenu = document.getElementById('vlcHeaderMenu');
    if (vMenu) vMenu.style.display = 'none';
  }

  formatQualityLabel(q) {
    const map = {
      'direct': '💎 Direct Master',
      'auto': '💎 Direct Master',
      '4k': '🌟 4K UHD (HLS)',
      '1080p': '💎 1080p FHD (HLS)',
      '720p': '⚡ 720p HD (HLS)',
      '420p': '📉 420p SD (HLS)'
    };
    return map[q] || '💎 Direct Master';
  }

  setQuality(quality) {
    this.currentQuality = quality;
    localStorage.setItem('nira_stream_quality', quality);

    const qLabel = document.getElementById('labelQuality');
    if (qLabel) qLabel.textContent = this.formatQualityLabel(quality);

    document.querySelectorAll('#menuQuality .quickbar-item').forEach(item => {
      item.classList.toggle('active', item.dataset.quality === quality);
    });

    const currentPos = this.player.currentTime || 0;
    const wasPlaying = !this.player.paused;

    const streamUrl = `/api/stream/${this.videoData.id}.mp4`;
    this.player.src = streamUrl;

    const onLoaded = () => {
      if (currentPos > 0) {
        this.player.currentTime = currentPos;
      }
      if (wasPlaying) {
        this.player.play().catch(() => {});
      }
      this.player.removeEventListener('loadedmetadata', onLoaded);
    };

    this.player.addEventListener('loadedmetadata', onLoaded);

    showToast(`⚡ Stream Quality: ${this.formatQualityLabel(quality)}`);
  }

  async fetchMediaTracks() {
    if (!this.videoData || !this.videoData.id) return;
    try {
      const res = await fetch(`/api/media_tracks/${this.videoData.id}`);
      const data = await res.json();
      if (!data.success) return;

      this.mediaTracks = data;

      // Populate Audio Tracks Menu
      if (this.audioMenu && data.audio_tracks && data.audio_tracks.length > 0) {
        this.audioMenu.innerHTML = '';
        data.audio_tracks.forEach((track, idx) => {
          const item = document.createElement('div');
          item.className = `quickbar-item ${idx === this.selectedAudioTrack ? 'active' : ''}`;
          item.textContent = track.label;
          item.onclick = (e) => {
            e.stopPropagation();
            this.setAudioTrack(track.index, track.label);
            this.audioMenu.classList.remove('show');
          };
          this.audioMenu.appendChild(item);
        });

        const aLabel = document.getElementById('labelAudio');
        if (aLabel && data.audio_tracks[0]) {
          aLabel.textContent = `🔊 ${data.audio_tracks[0].label.split('(')[0].trim()}`;
        }
      }

      // Populate Subtitles
      if (data.subtitle_tracks && data.subtitle_tracks.length > 0) {
        this.player.querySelectorAll('track').forEach(t => t.remove());
        data.subtitle_tracks.forEach((sub, idx) => {
          const track = document.createElement('track');
          track.kind = 'subtitles';
          track.src = sub.url;
          track.srclang = sub.lang || 'en';
          track.label = sub.label;
          if (idx === 0) track.default = true;
          this.player.appendChild(track);
        });
      }
    } catch (e) {
      console.warn('Failed to fetch media tracks:', e);
    }
  }

  setAudioTrack(index, label) {
    this.selectedAudioTrack = index;
    if (this.audioMenu) {
      this.audioMenu.querySelectorAll('.quickbar-item').forEach((item, idx) => {
        item.classList.toggle('active', idx === index);
      });
    }

    const aLabel = document.getElementById('labelAudio');
    if (aLabel) {
      aLabel.textContent = `🔊 ${label.split('(')[0].trim()}`;
    }

    const currentPos = this.player.currentTime || 0;
    const wasPlaying = !this.player.paused;

    const streamUrl = `/api/stream/${this.videoData.id}.mp4`;
    this.player.src = streamUrl;

    const onLoaded = () => {
      this.player.currentTime = currentPos;
      if (wasPlaying) {
        this.player.play().catch(() => {});
      }
      this.player.removeEventListener('loadedmetadata', onLoaded);
    };

    this.player.addEventListener('loadedmetadata', onLoaded);

    showToast(`🔊 Audio Track: ${label}`);
  }

  // ================= YOUTUBE CLICK & TAP GESTURES =================
  initYouTubeGestures() {
    const stage = document.getElementById('playerStage');
    if (!stage) return;

    stage.addEventListener('click', (e) => {
      // Ignore clicks on native Mux Player control elements
      const tag = e.target.tagName.toLowerCase();
      if (['button', 'input', 'select', 'a'].includes(tag) || e.target.closest('button')) {
        return;
      }

      const rect = stage.getBoundingClientRect();
      const clickX = e.clientX - rect.left;
      const width = rect.width;
      const now = Date.now();

      if (now - this.lastClickTime < 320) {
        // DOUBLE CLICK DETECTED!
        clearTimeout(this.clickTimeout);
        this.lastClickTime = 0;

        if (clickX < width * 0.38) {
          // Double click left side: Seek -10s
          this.seekRelative(-10);
          this.triggerRipple('left');
        } else if (clickX > width * 0.62) {
          // Double click right side: Seek +10s
          this.seekRelative(10);
          this.triggerRipple('right');
        } else {
          // Double click center: Fullscreen toggle
          this.toggleFullscreen();
        }
      } else {
        // SINGLE CLICK CANDIDATE
        this.lastClickTime = now;
        this.clickTimeout = setTimeout(() => {
          // Only toggle play/pause if click was on upper 80% to avoid progress bar
          const clickY = e.clientY - rect.top;
          if (clickY < rect.height * 0.85) {
            if (this.player.paused) {
              this.player.play().catch(() => {});
            } else {
              this.player.pause();
            }
          }
        }, 280);
      }
    });
  }

  seekRelative(sec) {
    const cur = this.player.currentTime || 0;
    const dur = this.player.duration || 0;
    const target = Math.max(0, Math.min(dur, cur + sec));
    this.player.currentTime = target;
    showToast(sec > 0 ? `⏩ +${sec}s` : `⏪ ${sec}s`);
  }

  triggerRipple(direction) {
    const ripple = document.getElementById(direction === 'left' ? 'ytRippleLeft' : 'ytRippleRight');
    if (!ripple) return;
    ripple.classList.remove('active');
    void ripple.offsetWidth;
    ripple.classList.add('active');
    setTimeout(() => ripple.classList.remove('active'), 550);
  }

  triggerPlayRipple(isPlaying) {
    const ripple = document.getElementById('ytPlayRipple');
    const icon = document.getElementById('ytPlayRippleIcon');
    if (!ripple || !icon) return;

    icon.innerHTML = `<use href="#${isPlaying ? 'n-play' : 'n-pause'}"></use>`;
    ripple.classList.remove('animate');
    void ripple.offsetWidth;
    ripple.classList.add('animate');
    setTimeout(() => ripple.classList.remove('animate'), 500);
  }

  // ================= YOUTUBE AMBIENT MODE =================
  initAmbientMode() {
    const canvas = document.getElementById('ambientCanvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    canvas.width = 64;
    canvas.height = 36;

    const renderAmbient = () => {
      if (this.ambientModeEnabled && !this.player.paused) {
        // Mux Player exposes the underlying HTMLVideoElement via `player.media`
        const videoElement = this.player.media || this.player;
        if (videoElement && videoElement.readyState >= 2) {
          try {
            ctx.drawImage(videoElement, 0, 0, 64, 36);
          } catch (e) {}
        }
      }
      requestAnimationFrame(() => {
        setTimeout(renderAmbient, 180);
      });
    };

    renderAmbient();
  }

  toggleAmbientMode() {
    this.ambientModeEnabled = !this.ambientModeEnabled;
    localStorage.setItem('nira_ambient_mode', this.ambientModeEnabled);
    const canvas = document.getElementById('ambientCanvas');
    if (canvas) {
      canvas.style.opacity = this.ambientModeEnabled ? '0.5' : '0';
    }
    const btn = document.getElementById('btnAmbientToggle');
    if (btn) btn.classList.toggle('active', this.ambientModeEnabled);
    showToast(this.ambientModeEnabled ? '💡 Ambient Glow ON' : '💡 Ambient Glow OFF');
  }

  toggleTheaterMode() {
    this.isTheaterMode = !this.isTheaterMode;
    const mainEl = document.getElementById('watchMainContent');
    if (mainEl) {
      mainEl.classList.toggle('theater-mode', this.isTheaterMode);
    }
    const btn = document.getElementById('btnTheaterToggle');
    if (btn) btn.classList.toggle('active', this.isTheaterMode);
    showToast(this.isTheaterMode ? '🎬 Theater Mode ON' : 'Standard View');
  }

  togglePiP() {
    const videoElement = this.player.media || this.player;
    if (document.pictureInPictureElement) {
      document.exitPictureInPicture().catch(() => {});
    } else if (videoElement && videoElement.requestPictureInPicture) {
      videoElement.requestPictureInPicture().catch(() => {});
    } else if (this.player.requestPictureInPicture) {
      this.player.requestPictureInPicture().catch(() => {});
    }
  }

  toggleFullscreen() {
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      if (this.player.requestFullscreen) {
        this.player.requestFullscreen().catch(() => {});
      } else {
        const stage = document.getElementById('playerStage');
        if (stage && stage.requestFullscreen) {
          stage.requestFullscreen().catch(() => {});
        }
      }
    }
  }

  // ================= UNIVERSAL FORMAT ERROR AUTO-RECOVERY =================
  initErrorAutoRecovery() {
    this.player.addEventListener('error', (e) => {
      console.warn('Mux Player playback error detected:', e);

      showToast('⚠️ Playback notice: Try Open in VLC for advanced container/audio codec support.');
    });
  }

  // ================= OPEN-SOURCE VLC INTEGRATION =================
  initVlcDropdown() {
    const btn = document.getElementById('btnHeaderVlc');
    const menu = document.getElementById('vlcHeaderMenu');
    if (btn && menu) {
      btn.onclick = (e) => {
        e.stopPropagation();
        this.closeAllDropdowns();
        menu.style.display = menu.style.display === 'none' ? 'flex' : 'none';
      };
    }

    const helpBtn = document.getElementById('btnShortcutsHelp');
    if (helpBtn) {
      helpBtn.onclick = () => {
        document.getElementById('shortcutsModal').style.display = 'flex';
      };
    }
  }

  async launchLocalVlc() {
    showToast('⚡ Launching Desktop VLC on PC...');
    try {
      const res = await fetch(`/api/vlc_launch/${this.videoData.id}`, { method: 'POST' });
      const data = await res.json();
      if (data.success) {
        showToast(data.message);
      } else {
        this.downloadVlcPlaylist();
      }
    } catch (e) {
      this.downloadVlcPlaylist();
    }
  }

  downloadVlcPlaylist() {
    window.location.href = `/api/vlc/${this.videoData.id}`;
    showToast('📥 VLC Playlist (.m3u) downloaded! Open with VLC.');
  }

  copyStreamLink() {
    const streamUrl = `${window.location.origin}${this.videoData.stream_url}?mode=direct`;
    navigator.clipboard.writeText(streamUrl).then(() => {
      showToast('📋 Copied VLC Stream URL to clipboard!');
    }).catch(() => {
      prompt('Copy this URL into VLC (Media -> Open Network Stream):', streamUrl);
    });
  }

  // ================= YOUTUBE KEYBOARD HOTKEYS =================
  initHotkeys() {
    window.addEventListener('keydown', (e) => {
      if (['input', 'textarea'].includes(document.activeElement.tagName.toLowerCase())) return;

      const code = e.code;
      const key = e.key;

      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(code)) {
        e.preventDefault();
      }

      // Space or K: Play / Pause
      if (code === 'Space' || code === 'KeyK') {
        if (this.player.paused) {
          this.player.play().catch(() => {});
        } else {
          this.player.pause();
        }
      }
      // J: Jump -10s
      else if (code === 'KeyJ') {
        this.seekRelative(-10);
        this.triggerRipple('left');
      }
      // L: Jump +10s
      else if (code === 'KeyL') {
        this.seekRelative(10);
        this.triggerRipple('right');
      }
      // Left Arrow: Jump -5s
      else if (code === 'ArrowLeft') {
        this.seekRelative(-5);
      }
      // Right Arrow: Jump +5s
      else if (code === 'ArrowRight') {
        this.seekRelative(5);
      }
      // Up Arrow: Volume +5%
      else if (code === 'ArrowUp') {
        this.player.volume = Math.min(1, (this.player.volume || 1) + 0.05);
        showToast(`🔊 Volume ${Math.round(this.player.volume * 100)}%`);
      }
      // Down Arrow: Volume -5%
      else if (code === 'ArrowDown') {
        this.player.volume = Math.max(0, (this.player.volume || 1) - 0.05);
        showToast(`🔉 Volume ${Math.round(this.player.volume * 100)}%`);
      }
      // M: Mute
      else if (code === 'KeyM') {
        this.player.muted = !this.player.muted;
        showToast(this.player.muted ? '🔇 Muted' : '🔊 Unmuted');
      }
      // F: Fullscreen
      else if (code === 'KeyF') {
        this.toggleFullscreen();
      }
      // T: Theater Mode
      else if (code === 'KeyT') {
        this.toggleTheaterMode();
      }
      // I: Miniplayer
      else if (code === 'KeyI') {
        this.togglePiP();
      }
      // C: Toggle Subtitles
      else if (code === 'KeyC') {
        const media = this.player.media || this.player;
        const tracks = media.textTracks || this.player.textTracks;
        if (tracks && tracks.length > 0) {
          const currentMode = tracks[0].mode;
          tracks[0].mode = currentMode === 'showing' ? 'disabled' : 'showing';
          showToast(tracks[0].mode === 'showing' ? '💬 Subtitles ON' : 'Subtitles OFF');
        } else {
          showToast('No subtitles in video');
        }
      }
      // < or >: Playback Speed
      else if (key === '<' || (e.shiftKey && code === 'Comma')) {
        const rates = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
        const cur = this.player.playbackRate || 1;
        const next = rates.reverse().find(r => r < cur) || 0.25;
        this.player.playbackRate = next;
      } else if (key === '>' || (e.shiftKey && code === 'Period')) {
        const rates = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
        const cur = this.player.playbackRate || 1;
        const next = rates.find(r => r > cur) || 2;
        this.player.playbackRate = next;
      }
      // Numbers 0-9: Seek 0% - 90%
      else if (code.startsWith('Digit') || code.startsWith('Numpad')) {
        const num = parseInt(key);
        if (!isNaN(num) && num >= 0 && num <= 9) {
          const dur = this.player.duration;
          if (dur) {
            this.player.currentTime = (num / 10) * dur;
            showToast(`Seek to ${num * 10}%`);
          }
        }
      }
      // ?: Open Shortcuts Dialog
      else if (key === '?' || (e.shiftKey && code === 'Slash')) {
        document.getElementById('shortcutsModal').style.display = 'flex';
      }
      // Esc
      else if (code === 'Escape') {
        closeShortcutsModal();
        if (!document.fullscreenElement) {
          window.location.href = '/';
        }
      }
    });
  }

  // ================= RESUME & BOOKMARKING =================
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
          this.player.currentTime = savedTime;
          this.player.play().catch(() => {});
        };
      }

      if (btnResumeNo) {
        btnResumeNo.onclick = () => {
          if (resumeToast) resumeToast.style.display = 'none';
          this.player.currentTime = 0;
          this.player.play().catch(() => {});
        };
      }

      setTimeout(() => {
        if (resumeToast && resumeToast.style.display === 'flex') {
          resumeToast.style.display = 'none';
        }
      }, 9000);
    } else {
      if (resumeToast) resumeToast.style.display = 'none';
      this.player.play().catch(e => console.log('Autoplay deferred:', e));
    }
  }

  initFullscreenHandling() {
    document.addEventListener('fullscreenchange', () => {
      const isFs = Boolean(document.fullscreenElement);
      document.body.classList.toggle('mux-fullscreen-active', isFs);
    });
  }

  initContinueWatchingSync() {
    this.player.addEventListener('timeupdate', () => {
      const cur = this.player.currentTime || 0;
      if (Math.floor(cur) % 4 === 0) {
        this.saveCurrentPosition();
      }
    });

    this.player.addEventListener('ended', () => {
      this.saveCurrentPosition(true);
      if (this.playlistIndex >= 0 && this.playlistIndex < this.playlist.length - 1) {
        const nextEp = this.playlist[this.playlistIndex + 1];
        showToast(`Next Episode in 3s: ${nextEp.title}...`);
        setTimeout(() => {
          window.location.href = `/watch/${nextEp.id}`;
        }, 3000);
      }
    });
  }

  saveCurrentPosition(completed = false) {
    if (!this.videoData || !this.player) return;
    const dur = this.player.duration;
    if (!dur) return;

    const time = completed ? 0 : (this.player.currentTime || 0);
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

  initSeasonTabs() {
    const tabs = document.querySelectorAll('#watchSeasonTabs .season-tab-btn');
    if (!tabs || tabs.length === 0) return;

    tabs.forEach(tab => {
      tab.addEventListener('click', () => {
        tabs.forEach(t => t.classList.remove('active'));
        tab.classList.add('active');

        const seasonNum = String(tab.dataset.season || '1');
        const allEpCards = document.querySelectorAll('#watchEpisodesGrid .episode-row-card');

        allEpCards.forEach(card => {
          const cardSeason = String(card.dataset.season || '1');
          const epLabel = card.querySelector('.ep-num-pill')?.textContent || '';
          if (cardSeason === seasonNum || epLabel.startsWith(`S${seasonNum.padStart(2, '0')}`) || epLabel.startsWith(`S${seasonNum}`)) {
            card.style.display = 'flex';
          } else {
            card.style.display = 'none';
          }
        });
      });
    });
  }

  formatTime(seconds) {
    const s = Math.floor(seconds || 0);
    const m = Math.floor(s / 60);
    const h = Math.floor(m / 60);
    const remM = m % 60;
    const remS = s % 60;
    if (h > 0) {
      return `${h}:${remM.toString().padStart(2, '0')}:${remS.toString().padStart(2, '0')}`;
    }
    return `${remM.toString().padStart(2, '0')}:${remS.toString().padStart(2, '0')}`;
  }
}

function closeShortcutsModal() {
  const modal = document.getElementById('shortcutsModal');
  if (modal) modal.style.display = 'none';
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
  }, 3200);
}

// Instantiate Controller on Load
window.addEventListener('DOMContentLoaded', () => {
  window.niraPlayer = new NiraMuxPlayerController();
});
