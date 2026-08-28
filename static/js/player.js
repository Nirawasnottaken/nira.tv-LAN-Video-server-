/**
 * NIRA.TV - ADVANCED CINEMATIC VIDEO PLAYER
 * Includes Quality Selector (High, Medium, Low/Data-Saver), Smooth Scrubbing,
 * Hotkeys, Resume Tracking, and Series Episode Flow.
 */

class NiraPlayer {
  constructor() {
    this.overlay = document.getElementById('playerOverlay');
    this.video = document.getElementById('videoElement');
    this.header = document.getElementById('playerHeader');
    this.controls = document.getElementById('playerControls');
    this.subTrack = document.getElementById('playerSubTrack');
    
    // Player Stage & Overlay
    this.playerStage = document.getElementById('playerStage');
    
    // Header & Modal Controls
    this.titleEl = document.getElementById('playerVideoTitle');
    this.subEl = document.getElementById('playerVideoSub');
    this.epBadgeEl = document.getElementById('playerEpBadge');
    this.backBtn = document.getElementById('playerBackBtn');
    this.closeBtn = document.getElementById('playerCloseBtn');
    this.epJumpHeaderBtn = document.getElementById('playerEpJumpHeaderBtn');
    this.headerQualityPill = document.getElementById('playerHeaderQualityPill');
    this.headerAudioPill = document.getElementById('playerHeaderAudioPill');

    // Indicators
    this.spinner = document.getElementById('playerSpinner');
    this.bigPlay = document.getElementById('playerBigPlay');

    // Timeline
    this.timeline = document.getElementById('playerTimeline');
    this.progress = document.getElementById('timelineProgress');
    this.buffer = document.getElementById('timelineBuffer');
    this.scrubber = document.getElementById('timelineScrubber');
    this.tooltip = document.getElementById('timelineTooltip');

    // Dock Controls
    this.playBtn = document.getElementById('ctrlPlayPause');
    this.playIcon = document.getElementById('ctrlPlayIcon');
    this.skipBack = document.getElementById('ctrlSkipBack');
    this.skipForward = document.getElementById('ctrlSkipForward');
    this.muteBtn = document.getElementById('ctrlMute');
    this.volIcon = document.getElementById('ctrlVolumeIcon');
    this.volSlider = document.getElementById('ctrlVolumeSlider');
    this.currentTimeEl = document.getElementById('currentTime');
    this.durationTimeEl = document.getElementById('durationTime');

    // Quality Selector Dropdown (Stream, 4k, 1080p, 720p, 420p)
    this.qualityBtn = document.getElementById('ctrlQualityBtn');
    this.qualityLabel = document.getElementById('qualityLabel');
    this.qualityMenu = document.getElementById('qualityMenu');
    this.currentQuality = localStorage.getItem('nira_stream_quality') || 'direct';

    // Audio Tracks Dropdown
    this.audioBtn = document.getElementById('ctrlAudioBtn');
    this.audioLabel = document.getElementById('audioLabel');
    this.audioMenu = document.getElementById('audioMenu');
    this.audioTracksList = document.getElementById('audioTracksList');
    this.selectedAudioTrack = 0;

    // Subtitles Dropdown
    this.subBtn = document.getElementById('ctrlSubtitles');
    this.subIcon = document.getElementById('ctrlSubIcon');
    this.subtitlesMenu = document.getElementById('subtitlesMenu');
    this.subtitlesTracksList = document.getElementById('subtitlesTracksList');
    this.subOptOff = document.getElementById('subOptOff');
    this.subtitlesEnabled = false;

    // Speed & Episodes & Fullscreen
    this.nextBtn = document.getElementById('ctrlNextBtn');
    this.episodesDockBtn = document.getElementById('ctrlEpisodesDockBtn');
    this.speedBtn = document.getElementById('ctrlSpeedBtn');
    this.speedLabel = document.getElementById('speedLabel');
    this.speedMenu = document.getElementById('speedMenu');
    this.fsBtn = document.getElementById('ctrlFullscreen');
    this.fsIcon = document.getElementById('ctrlFullscreenIcon');

    // Scroll Down & Episodes Hub Elements
    this.scrollCue = document.getElementById('playerScrollCue');
    this.scrollCueBtn = document.getElementById('playerScrollCueBtn');
    this.scrollCueText = document.getElementById('playerScrollCueText');
    this.scrollContent = document.getElementById('playerScrollContent');
    this.scrollTopBtn = document.getElementById('playerScrollTopBtn');

    // Series section below video
    this.seriesSection = document.getElementById('playerSeriesSection');
    this.seriesTitle = document.getElementById('playerSeriesTitle');
    this.seriesEpCount = document.getElementById('playerSeriesEpCount');
    this.seriesQuality = document.getElementById('playerSeriesQuality');
    this.seriesYear = document.getElementById('playerSeriesYear');
    this.seriesTags = document.getElementById('playerSeriesTags');
    this.seasonTabs = document.getElementById('playerSeasonTabs');
    this.episodesGrid = document.getElementById('playerEpisodesGrid');

    // Movie section below video
    this.movieSection = document.getElementById('playerMovieSection');
    this.movieTitle = document.getElementById('playerMovieTitle');
    this.movieYear = document.getElementById('playerMovieYear');
    this.movieQuality = document.getElementById('playerMovieQuality');
    this.movieAudio = document.getElementById('playerMovieAudio');
    this.movieSize = document.getElementById('playerMovieSize');
    this.movieTags = document.getElementById('playerMovieTags');
    this.movieDesc = document.getElementById('playerMovieDesc');
    this.upNextTrack = document.getElementById('playerUpNextTrack');

    // Resume Toast
    this.resumeToast = document.getElementById('resumeToast');
    this.resumeTimeDisplay = document.getElementById('resumeTimeDisplay');
    this.btnResumeYes = document.getElementById('btnResumeYes');
    this.btnResumeNo = document.getElementById('btnResumeNo');

    // Internal State
    this.currentVideo = null;
    this.currentSeries = null;
    this.playlist = [];
    this.playlistIndex = -1;
    this.idleTimer = null;
    this.isScrubbing = false;

    this.initEvents();
  }

  initEvents() {
    if (this.backBtn) this.backBtn.addEventListener('click', () => this.close());
    if (this.closeBtn) this.closeBtn.addEventListener('click', () => this.close());
    if (this.playBtn) this.playBtn.addEventListener('click', () => this.togglePlay());
    if (this.video) this.video.addEventListener('click', () => this.togglePlay());

    if (this.skipBack) this.skipBack.addEventListener('click', () => this.seekBy(-10));
    if (this.skipForward) this.skipForward.addEventListener('click', () => this.seekBy(10));

    if (this.muteBtn) this.muteBtn.addEventListener('click', () => this.toggleMute());
    if (this.volSlider) this.volSlider.addEventListener('input', (e) => this.setVolume(parseFloat(e.target.value)));

    // Quality Dropdown Menu
    if (this.qualityBtn && this.qualityMenu) {
      this.qualityBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.closeAllMenus();
        this.qualityMenu.style.display = this.qualityMenu.style.display === 'block' ? 'none' : 'block';
      });

      document.querySelectorAll('#qualityMenu .dock-opt').forEach(opt => {
        opt.addEventListener('click', (e) => {
          e.stopPropagation();
          const q = e.currentTarget.dataset.quality;
          this.setQuality(q);
          this.qualityMenu.style.display = 'none';
        });
      });
    }

    // Audio Tracks Dropdown Menu
    if (this.audioBtn && this.audioMenu) {
      this.audioBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.closeAllMenus();
        this.audioMenu.style.display = this.audioMenu.style.display === 'block' ? 'none' : 'block';
      });
    }

    // Subtitles Dropdown Menu
    if (this.subBtn && this.subtitlesMenu) {
      this.subBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.closeAllMenus();
        this.subtitlesMenu.style.display = this.subtitlesMenu.style.display === 'block' ? 'none' : 'block';
      });

      if (this.subOptOff) {
        this.subOptOff.addEventListener('click', (e) => {
          e.stopPropagation();
          this.disableSubtitles();
          this.subtitlesMenu.style.display = 'none';
        });
      }
    }

    // Close dropdowns on outside click
    document.addEventListener('click', () => this.closeAllMenus());

    // Scroll Down & Up Triggers
    if (this.epJumpHeaderBtn) {
      this.epJumpHeaderBtn.addEventListener('click', () => this.scrollToDetails());
    }
    if (this.episodesDockBtn) {
      this.episodesDockBtn.addEventListener('click', () => this.scrollToDetails());
    }
    if (this.scrollCueBtn) {
      this.scrollCueBtn.addEventListener('click', () => this.scrollToDetails());
    }
    if (this.scrollTopBtn) {
      this.scrollTopBtn.addEventListener('click', () => this.scrollToVideo());
    }

    // Scroll tracking on overlay
    if (this.overlay) {
      this.overlay.addEventListener('scroll', () => {
        const top = this.overlay.scrollTop;
        if (this.scrollTopBtn) {
          if (top > 250) {
            this.scrollTopBtn.classList.add('visible');
          } else {
            this.scrollTopBtn.classList.remove('visible');
          }
        }
      });
    }

    // Timeline Scrubbing
    if (this.timeline) {
      this.timeline.addEventListener('mousedown', (e) => this.startScrub(e));
      this.timeline.addEventListener('mousemove', (e) => this.updateTooltip(e));
      this.timeline.addEventListener('mouseleave', () => {
        if (this.tooltip) this.tooltip.style.display = 'none';
      });
    }
    window.addEventListener('mousemove', (e) => {
      if (this.isScrubbing) this.scrub(e);
    });
    window.addEventListener('mouseup', () => {
      if (this.isScrubbing) this.isScrubbing = false;
    });

    // Speed Menu
    if (this.speedBtn && this.speedMenu) {
      this.speedBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.closeAllMenus();
        this.speedMenu.style.display = this.speedMenu.style.display === 'block' ? 'none' : 'block';
      });
      document.querySelectorAll('#speedMenu .dock-opt').forEach(opt => {
        opt.addEventListener('click', (e) => {
          const speed = parseFloat(e.currentTarget.dataset.speed);
          this.setSpeed(speed);
          this.speedMenu.style.display = 'none';
        });
      });
      document.addEventListener('click', () => {
        if (this.speedMenu) this.speedMenu.style.display = 'none';
      });
    }

    if (this.fsBtn) this.fsBtn.addEventListener('click', () => this.toggleFullscreen());
    document.addEventListener('fullscreenchange', () => this.updateFullscreenIcon());
    document.addEventListener('webkitfullscreenchange', () => this.updateFullscreenIcon());

    if (this.nextBtn) this.nextBtn.addEventListener('click', () => this.playNext());

    // Video events
    if (this.video) {
      this.video.addEventListener('timeupdate', () => this.onTimeUpdate());
      this.video.addEventListener('progress', () => this.onBufferUpdate());
      this.video.addEventListener('loadedmetadata', () => this.onMetadataLoaded());
      this.video.addEventListener('play', () => this.onPlayStateChange(true));
      this.video.addEventListener('pause', () => this.onPlayStateChange(false));
      this.video.addEventListener('waiting', () => {
        if (this.spinner) this.spinner.style.display = 'block';
      });
      this.video.addEventListener('canplay', () => {
        if (this.spinner) this.spinner.style.display = 'none';
      });
      this.video.addEventListener('ended', () => this.onEnded());
    }

    // Idle
    if (this.overlay) {
      this.overlay.addEventListener('mousemove', () => this.resetIdleTimer());
      this.overlay.addEventListener('touchstart', () => this.resetIdleTimer());
    }

    // Hotkeys
    window.addEventListener('keydown', (e) => {
      if (!this.overlay || this.overlay.style.display === 'none') return;
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
        e.preventDefault();
      }

      switch (e.code) {
        case 'Space':
        case 'KeyK':
          this.togglePlay();
          break;
        case 'KeyF':
          this.toggleFullscreen();
          break;
        case 'KeyM':
          this.toggleMute();
          break;
        case 'ArrowLeft':
          this.seekBy(-10);
          showToast('⏪ -10s');
          break;
        case 'ArrowRight':
          this.seekBy(10);
          showToast('⏩ +10s');
          break;
        case 'ArrowUp':
          this.setVolume(Math.min(1, this.video.volume + 0.1));
          showToast(`🔊 Volume ${Math.round(this.video.volume * 100)}%`);
          break;
        case 'ArrowDown':
          this.setVolume(Math.max(0, this.video.volume - 0.1));
          showToast(`🔉 Volume ${Math.round(this.video.volume * 100)}%`);
          break;
        case 'KeyC':
          if (this.subBtn) this.subBtn.click();
          break;
        case 'Escape':
          if (!document.fullscreenElement && !document.webkitFullscreenElement) {
            this.close();
          }
          break;
      }
    });

    // Resume buttons
    if (this.btnResumeYes) {
      this.btnResumeYes.addEventListener('click', () => {
        if (this.resumeToast) this.resumeToast.style.display = 'none';
        if (this.resumeTargetTime && this.video) {
          this.video.currentTime = this.resumeTargetTime;
        }
        if (this.video) this.video.play();
      });
    }

    if (this.btnResumeNo) {
      this.btnResumeNo.addEventListener('click', () => {
        if (this.resumeToast) this.resumeToast.style.display = 'none';
        if (this.video) {
          this.video.currentTime = 0;
          this.video.play();
        }
      });
    }
  }

  scrollToDetails() {
    if (this.scrollContent) {
      this.scrollContent.scrollIntoView({ behavior: 'smooth' });
    }
  }

  scrollToVideo() {
    this.overlay.scrollTo({ top: 0, behavior: 'smooth' });
  }

  renderTagChips(container, tags = []) {
    if (!container) return;
    container.innerHTML = '';
    if (!tags || tags.length === 0) return;

    tags.forEach(tag => {
      const chip = document.createElement('span');
      chip.className = 'tag-pill';
      chip.textContent = tag;
      chip.onclick = (e) => {
        e.stopPropagation();
        this.close();
        if (window.filterByTag) {
          window.filterByTag(tag);
        }
      };
      container.appendChild(chip);
    });
  }

  open(videoItem, playlist = []) {
    if (!videoItem) return;
    this.currentVideo = videoItem;
    this.playlist = playlist || [];
    this.playlistIndex = this.playlist.findIndex(v => v.id === videoItem.id);

    // Header info
    if (this.titleEl) this.titleEl.textContent = videoItem.title || 'Playing';
    if (this.subEl) this.subEl.textContent = `${videoItem.quality || '1080p'} • ${videoItem.audio || '5.1 Surround'} • ${videoItem.size || ''}`;

    if (this.epBadgeEl) {
      if (videoItem.is_series && videoItem.episode_label) {
        this.epBadgeEl.textContent = videoItem.episode_label;
        this.epBadgeEl.style.display = 'inline-block';
      } else {
        this.epBadgeEl.style.display = 'none';
      }
    }

    // Next Button state
    if (this.nextBtn) {
      if (this.playlistIndex >= 0 && this.playlistIndex < this.playlist.length - 1) {
        this.nextBtn.style.display = 'flex';
      } else {
        this.nextBtn.style.display = 'none';
      }
    }

    // Video Source with Quality param
    if (this.video) {
      this.video.src = `${videoItem.stream_url}?quality=${this.currentQuality}&audio_track=${this.selectedAudioTrack}`;
    }
    this.updateQualityUI();

    // Update Header info pills
    if (this.headerQualityPill) {
      this.headerQualityPill.textContent = this.formatQualityBadge(this.currentQuality);
    }
    if (this.headerAudioPill) {
      this.headerAudioPill.textContent = videoItem.audio || '5.1 Audio';
    }

    // Fetch and populate dynamic audio & subtitle streams in file
    this.fetchMediaTracks(videoItem.id);

    // Resume check
    const savedTime = this.getSavedPosition(videoItem.id);
    if (this.overlay) {
      this.overlay.style.display = 'flex';
      this.overlay.scrollTop = 0;
    }
    document.body.style.overflow = 'hidden';

    // Render Scroll-Down Seasons / Episodes Hub / Movie details
    this.renderScrollContent(videoItem, playlist);

    if (this.video) {
      this.video.load();

      if (savedTime && savedTime > 10) {
        this.resumeTargetTime = savedTime;
        if (this.resumeTimeDisplay) this.resumeTimeDisplay.textContent = this.formatTime(savedTime);
        if (this.resumeToast) this.resumeToast.style.display = 'flex';
        setTimeout(() => {
          if (this.resumeToast && this.resumeToast.style.display === 'flex') {
            this.resumeToast.style.display = 'none';
          }
        }, 7000);
      } else {
        if (this.resumeToast) this.resumeToast.style.display = 'none';
        this.video.play().catch(e => console.log('Autoplay deferred:', e));
      }
    }

    this.resetIdleTimer();
  }

  async fetchMediaTracks(videoId) {
    try {
      const res = await fetch(`/api/media_tracks/${videoId}`);
      const data = await res.json();
      if (!data.success) return;

      this.mediaTracks = data;

      // 1. Populate Audio Tracks Dropdown
      if (this.audioTracksList && data.audio_tracks) {
        this.audioTracksList.innerHTML = '';
        data.audio_tracks.forEach((track, idx) => {
          const opt = document.createElement('div');
          const isActive = idx === this.selectedAudioTrack;
          opt.className = `dock-opt ${isActive ? 'active' : ''}`;
          opt.dataset.track = track.index;
          opt.innerHTML = `
            <div class="opt-text-group">
              <div class="opt-title-line">
                <svg class="n-icon opt-check"><use href="#n-check"></use></svg>
                <span>${track.label}</span>
              </div>
            </div>
          `;
          opt.onclick = (e) => {
            e.stopPropagation();
            this.setAudioTrack(track.index, track.label);
            if (this.audioMenu) this.audioMenu.style.display = 'none';
          };
          this.audioTracksList.appendChild(opt);
        });

        // Set primary audio pill
        if (this.headerAudioPill && data.primary_audio) {
          this.headerAudioPill.textContent = data.primary_audio;
        }
      }

      // 2. Populate Subtitles Dropdown
      if (this.subtitlesTracksList && data.subtitle_tracks) {
        this.subtitlesTracksList.innerHTML = '';
        if (data.subtitle_tracks.length === 0) {
          const empty = document.createElement('div');
          empty.style.padding = '8px 14px';
          empty.style.color = 'var(--text-muted)';
          empty.style.fontSize = '0.75rem';
          empty.textContent = 'No Subtitle Tracks Detected';
          this.subtitlesTracksList.appendChild(empty);
        } else {
          data.subtitle_tracks.forEach(track => {
            const opt = document.createElement('div');
            opt.className = 'dock-opt';
            opt.innerHTML = `
              <div class="opt-text-group">
                <div class="opt-title-line">
                  <svg class="n-icon opt-check"><use href="#n-check"></use></svg>
                  <span>${track.label}</span>
                </div>
              </div>
            `;
            opt.onclick = (e) => {
              e.stopPropagation();
              this.setSubtitleTrack(track);
              if (this.subtitlesMenu) this.subtitlesMenu.style.display = 'none';
            };
            this.subtitlesTracksList.appendChild(opt);
          });
        }
      }
    } catch (e) {
      console.warn("Failed to fetch media tracks:", e);
    }
  }

  setAudioTrack(index, label) {
    this.selectedAudioTrack = index;
    if (this.audioTracksList) {
      this.audioTracksList.querySelectorAll('.dock-opt').forEach(el => {
        el.classList.toggle('active', parseInt(el.dataset.track) === index);
      });
    }

    if (this.currentVideo) {
      const currentPos = this.video.currentTime || 0;
      const wasPlaying = !this.video.paused;

      this.video.src = `${this.currentVideo.stream_url}?quality=${this.currentQuality}&audio_track=${index}&start=${Math.floor(currentPos)}`;
      this.video.load();
      this.video.currentTime = currentPos;

      if (wasPlaying) {
        this.video.play().catch(() => {});
      }
      showToast(`🔊 Audio: ${label}`);
    }
  }

  setSubtitleTrack(track) {
    if (!track || !this.subTrack) return;
    this.subTrack.src = track.url;
    this.subTrack.track.mode = 'showing';
    this.subtitlesEnabled = true;
    if (this.subIcon) this.subIcon.style.color = '#00d2d3';

    if (this.subOptOff) this.subOptOff.classList.remove('active');
    if (this.subtitlesTracksList) {
      this.subtitlesTracksList.querySelectorAll('.dock-opt').forEach(el => el.classList.remove('active'));
    }
    showToast(`💬 Subtitles: ${track.label}`);
  }

  disableSubtitles() {
    if (this.subTrack) {
      this.subTrack.src = '';
      this.subTrack.track.mode = 'disabled';
    }
    this.subtitlesEnabled = false;
    if (this.subIcon) this.subIcon.style.color = '#fff';
    if (this.subOptOff) this.subOptOff.classList.add('active');
    if (this.subtitlesTracksList) {
      this.subtitlesTracksList.querySelectorAll('.dock-opt').forEach(el => el.classList.remove('active'));
    }
    showToast('Subtitles: Disabled');
  }

  setQuality(quality) {
    if (this.currentQuality === quality && this.video.src) return;
    this.currentQuality = quality;
    localStorage.setItem('nira_stream_quality', quality);
    this.updateQualityUI();

    if (this.currentVideo) {
      const currentPos = this.video.currentTime || 0;
      const wasPlaying = !this.video.paused;

      this.video.src = `${this.currentVideo.stream_url}?quality=${quality}&audio_track=${this.selectedAudioTrack}&start=${Math.floor(currentPos)}`;
      this.video.load();
      this.video.currentTime = currentPos;

      if (wasPlaying) {
        this.video.play().catch(() => {});
      }
      showToast(`⚡ Quality Switched: ${this.formatQualityLabel(quality)}`);
    }
  }

  updateQualityUI() {
    if (this.qualityLabel) {
      this.qualityLabel.textContent = this.formatQualityLabel(this.currentQuality);
    }
    if (this.headerQualityPill) {
      this.headerQualityPill.textContent = this.formatQualityBadge(this.currentQuality);
    }
    document.querySelectorAll('#qualityMenu .dock-opt').forEach(opt => {
      opt.classList.toggle('active', opt.dataset.quality === this.currentQuality);
    });
  }

  formatQualityLabel(q) {
    const labels = {
      'direct': 'Stream',
      '4k': '4K (2160p)',
      '1080p': '1080p FHD',
      '720p': '720p HD',
      '420p': '420p SD',
      '480p': '480p SD'
    };
    return labels[q] || 'Stream';
  }

  formatQualityBadge(q) {
    const badges = {
      'direct': 'DIRECT STREAM',
      '4k': '4K UHD',
      '1080p': '1080p FHD',
      '720p': '720p HD',
      '420p': '420p SD'
    };
    return badges[q] || 'STREAM';
  }

  closeAllMenus() {
    if (this.qualityMenu) this.qualityMenu.style.display = 'none';
    if (this.audioMenu) this.audioMenu.style.display = 'none';
    if (this.subtitlesMenu) this.subtitlesMenu.style.display = 'none';
    if (this.speedMenu) this.speedMenu.style.display = 'none';
  }

  renderScrollContent(videoItem, playlist = []) {
    let currentSeries = null;
    const seriesList = window.mediaCatalog?.series || [];

    if (videoItem.is_series) {
      if (videoItem.series_title) {
        currentSeries = seriesList.find(s => s.title.toLowerCase() === videoItem.series_title.toLowerCase());
      }
      if (!currentSeries) {
        currentSeries = seriesList.find(s => s.episodes && s.episodes.some(e => e.id === videoItem.id));
      }
    }

    if (currentSeries || videoItem.is_series) {
      this.currentSeries = currentSeries;
      this.seriesSection.style.display = 'block';
      this.movieSection.style.display = 'none';
      if (this.epJumpHeaderBtn) this.epJumpHeaderBtn.style.display = 'inline-flex';
      if (this.episodesDockBtn) this.episodesDockBtn.style.display = 'flex';
      if (this.scrollCueText) this.scrollCueText.textContent = 'Scroll down for Series Episodes & Seasons';

      const sTitle = currentSeries ? currentSeries.title : (videoItem.series_title || videoItem.title);
      const sEpisodes = currentSeries ? currentSeries.episodes : (playlist.length > 0 ? playlist : [videoItem]);
      const sTags = currentSeries ? currentSeries.tags : (videoItem.tags || ['TV Series']);

      this.seriesTitle.textContent = sTitle;
      this.seriesEpCount.textContent = `${sEpisodes.length} Episodes`;
      this.seriesQuality.textContent = videoItem.quality || '1080p HD';
      this.seriesYear.textContent = videoItem.year || '2024';

      this.renderTagChips(this.seriesTags, sTags);

      // Render Season Tabs
      const seasons = currentSeries?.seasons || {};
      const seasonKeys = Object.keys(seasons).sort((a, b) => parseInt(a) - parseInt(b));
      this.seasonTabs.innerHTML = '';

      if (seasonKeys.length > 1) {
        this.seasonTabs.style.display = 'flex';
        const activeSeason = videoItem.season ? String(videoItem.season) : seasonKeys[0];

        seasonKeys.forEach(sNum => {
          const tab = document.createElement('button');
          tab.className = `player-season-tab ${sNum === activeSeason ? 'active' : ''}`;
          tab.textContent = `Season ${sNum}`;
          tab.onclick = () => {
            this.seasonTabs.querySelectorAll('.player-season-tab').forEach(t => t.classList.remove('active'));
            tab.classList.add('active');
            this.renderEpisodeCards(seasons[sNum], sEpisodes);
          };
          this.seasonTabs.appendChild(tab);
        });
        this.renderEpisodeCards(seasons[activeSeason] || sEpisodes, sEpisodes);
      } else {
        this.seasonTabs.style.display = 'none';
        this.renderEpisodeCards(sEpisodes, sEpisodes);
      }
    } else {
      this.currentSeries = null;
      this.seriesSection.style.display = 'none';
      this.movieSection.style.display = 'block';
      if (this.epJumpHeaderBtn) this.epJumpHeaderBtn.style.display = 'none';
      if (this.episodesDockBtn) this.episodesDockBtn.style.display = 'none';
      if (this.scrollCueText) this.scrollCueText.textContent = 'Scroll down for Movie Details & Up Next';

      this.movieTitle.textContent = videoItem.title;
      this.movieYear.textContent = videoItem.year || '2024';
      this.movieQuality.textContent = videoItem.quality || '1080p FHD';
      this.movieAudio.textContent = videoItem.audio || '5.1 Audio';
      this.movieSize.textContent = videoItem.size || '';
      this.movieDesc.textContent = `Streaming file '${videoItem.filename}' directly from your high-speed LAN storage with instant response.`;

      this.renderTagChips(this.movieTags, videoItem.tags);

      // Populate Up Next / More Movies
      if (this.upNextTrack) {
        this.upNextTrack.innerHTML = '';
        const allMovies = (window.mediaCatalog?.movies || []).filter(m => m.id !== videoItem.id);
        const candidates = allMovies.length > 0 ? allMovies : (window.mediaCatalog?.all_videos || []).filter(v => v.id !== videoItem.id);

        candidates.slice(0, 10).forEach(m => {
          const card = document.createElement('div');
          card.className = 'video-card player-upnext-card';
          card.innerHTML = `
            <div class="card-thumb-wrapper">
              <img class="card-thumb" src="${m.poster_url}" alt="${m.title}" loading="lazy">
              <span class="card-quality-badge">${m.quality || 'HD'}</span>
            </div>
            <div class="card-info">
              <div class="card-title">${m.title}</div>
              <div class="card-meta-row">
                <span>${m.year || '2024'} • ${m.size || ''}</span>
              </div>
            </div>
          `;
          card.onclick = () => {
            this.open(m, candidates);
            this.scrollToVideo();
          };
          this.upNextTrack.appendChild(card);
        });
      }
    }
  }

  renderEpisodeCards(episodesList, fullPlaylist) {
    this.episodesGrid.innerHTML = '';
    if (!episodesList || episodesList.length === 0) return;

    episodesList.forEach((ep, idx) => {
      const isPlaying = this.currentVideo && this.currentVideo.id === ep.id;
      const card = document.createElement('div');
      card.className = `player-episode-row ${isPlaying ? 'now-playing' : ''}`;
      
      const epNum = ep.episode || (idx + 1);
      const epLabel = ep.episode_label || `EP ${epNum < 10 ? '0' : ''}${epNum}`;

      card.innerHTML = `
        <div class="ep-row-left">
          <div class="ep-row-thumb-box">
            <img class="ep-row-thumb" src="${ep.poster_url}" alt="${ep.title}" loading="lazy">
            <div class="ep-row-play-overlay">
              <svg class="n-icon"><use href="#n-play"></use></svg>
            </div>
          </div>
          <div class="ep-row-info">
            <div class="ep-row-title-row">
              <span class="ep-num-pill">${epLabel}</span>
              <span class="ep-row-title">${ep.title}</span>
              ${isPlaying ? '<span class="now-playing-badge"><svg class="n-icon"><use href="#n-bolt"></use></svg> NOW PLAYING</span>' : ''}
            </div>
            <div class="ep-row-meta">
              <span>${ep.quality || 'HD'}</span>
              <span class="meta-dot">•</span>
              <span>${ep.audio || '5.1'}</span>
              <span class="meta-dot">•</span>
              <span>${ep.size || ''}</span>
              <span class="meta-dot">•</span>
              <span class="ep-file-name">${ep.filename}</span>
            </div>
          </div>
        </div>
        <div class="ep-row-right">
          <button class="btn ${isPlaying ? 'btn-secondary' : 'btn-primary'} btn-sm ep-play-btn">
            <svg class="n-icon"><use href="#n-play"></use></svg> ${isPlaying ? 'Playing' : 'Play'}
          </button>
        </div>
      `;

      card.onclick = () => {
        if (!isPlaying) {
          this.open(ep, fullPlaylist);
          this.scrollToVideo();
          showToast(`▶ Now Playing: ${ep.title}`);
        } else {
          this.scrollToVideo();
        }
      };

      this.episodesGrid.appendChild(card);
    });
  }

  setStreamMode(mode) {
    if (this.streamMode === mode && this.video.src && !this.video.src.endsWith('=')) return;
    this.streamMode = mode;
    localStorage.setItem('nira_stream_mode', mode);
    this.updateStreamModeUI();

    if (this.currentVideo) {
      const currentPos = this.video.currentTime || 0;
      const wasPlaying = !this.video.paused;

      this.video.src = `${this.currentVideo.stream_url}?mode=${mode}&start=${Math.floor(currentPos)}`;
      this.video.load();
      this.video.currentTime = currentPos;

      if (wasPlaying) {
        this.video.play().catch(() => {});
      }
      showToast(mode === 'compressed' ? '📉 Compressed Stream (Less Network Usage)' : '⚡ Direct Stream (Max Quality • More Network)');
    }

    if (window.syncGlobalStreamModeUI) {
      window.syncGlobalStreamModeUI(mode);
    }
  }

  updateStreamModeUI() {
    document.querySelectorAll('#headerStreamSegmented .seg-btn, #dockStreamSegmented .seg-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.mode === this.streamMode);
    });
  }

  close() {
    this.saveCurrentPosition();
    this.video.pause();
    this.video.src = '';
    this.overlay.style.display = 'none';
    document.body.style.overflow = '';
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
    clearTimeout(this.idleTimer);
    
    if (window.renderContinueWatching) {
      window.renderContinueWatching();
    }
  }

  togglePlay() {
    if (this.video.paused) {
      this.video.play();
    } else {
      this.video.pause();
    }
  }

  seekBy(seconds) {
    if (!this.video.duration) return;
    this.video.currentTime = Math.max(0, Math.min(this.video.duration, this.video.currentTime + seconds));
  }

  setVolume(vol) {
    this.video.volume = Math.max(0, Math.min(1, vol));
    this.volSlider.value = this.video.volume;
    const volIconUse = this.volIcon.querySelector('use');
    if (this.video.volume === 0) {
      if (volIconUse) volIconUse.setAttribute('href', '#n-vol-mute');
      this.volIcon.className = 'n-icon';
    } else if (this.video.volume < 0.5) {
      if (volIconUse) volIconUse.setAttribute('href', '#n-vol-down');
      this.volIcon.className = 'n-icon';
    } else {
      if (volIconUse) volIconUse.setAttribute('href', '#n-vol-up');
      this.volIcon.className = 'n-icon';
    }
  }

  toggleMute() {
    if (this.video.volume > 0) {
      this.prevVolume = this.video.volume;
      this.setVolume(0);
    } else {
      this.setVolume(this.prevVolume || 1);
    }
  }

  setSpeed(speed) {
    this.video.playbackRate = speed;
    this.speedLabel.textContent = `${speed}x`;
    document.querySelectorAll('#speedMenu .dock-opt').forEach(el => {
      el.classList.toggle('active', parseFloat(el.dataset.speed) === speed);
    });
    showToast(`Speed: ${speed}x`);
  }

  toggleSubtitles() {
    if (!this.currentVideo?.has_subtitles) return;
    this.subtitlesEnabled = !this.subtitlesEnabled;
    this.subTrack.track.mode = this.subtitlesEnabled ? 'showing' : 'hidden';
    this.subIcon.style.color = this.subtitlesEnabled ? '#e50914' : '#fff';
    showToast(this.subtitlesEnabled ? 'Subtitles: ON' : 'Subtitles: OFF');
  }

  async togglePiP() {
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (this.video !== document.pictureInPictureElement) {
        await this.video.requestPictureInPicture();
      }
    } catch (e) {
      showToast('Picture-in-Picture not supported');
    }
  }

  toggleFullscreen() {
    const isFs = document.fullscreenElement || document.webkitFullscreenElement;
    if (!isFs) {
      const target = this.playerStage || this.overlay;
      if (target.requestFullscreen) {
        target.requestFullscreen().catch(err => {
          console.warn("Fullscreen request error:", err);
        });
      } else if (target.webkitRequestFullscreen) {
        target.webkitRequestFullscreen();
      } else if (this.video.webkitEnterFullscreen) {
        this.video.webkitEnterFullscreen();
      }
      if (this.playerStage) this.playerStage.classList.add('is-fullscreen');
      if (this.overlay) this.overlay.classList.add('fullscreen-active');
      document.body.style.overflow = 'hidden';
      document.body.style.touchAction = 'none';
    } else {
      if (document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      } else if (document.webkitExitFullscreen) {
        document.webkitExitFullscreen();
      }
      if (this.playerStage) this.playerStage.classList.remove('is-fullscreen');
      if (this.overlay) this.overlay.classList.remove('fullscreen-active');
      document.body.style.overflow = '';
      document.body.style.touchAction = '';
    }
  }

  updateFullscreenIcon() {
    const isFs = !!(document.fullscreenElement || document.webkitFullscreenElement);
    const fsUse = this.fsIcon ? this.fsIcon.querySelector('use') : null;
    if (isFs) {
      if (fsUse) fsUse.setAttribute('href', '#n-compress');
      if (this.playerStage) this.playerStage.classList.add('is-fullscreen');
      if (this.overlay) this.overlay.classList.add('fullscreen-active');
      document.body.style.overflow = 'hidden';
      document.body.style.touchAction = 'none';
    } else {
      if (fsUse) fsUse.setAttribute('href', '#n-fullscreen');
      if (this.playerStage) this.playerStage.classList.remove('is-fullscreen');
      if (this.overlay) this.overlay.classList.remove('fullscreen-active');
      document.body.style.overflow = '';
      document.body.style.touchAction = '';
    }
  }

  playNext() {
    if (this.playlistIndex >= 0 && this.playlistIndex < this.playlist.length - 1) {
      const nextVideo = this.playlist[this.playlistIndex + 1];
      this.open(nextVideo, this.playlist);
      showToast(`Next Episode: ${nextVideo.title}`);
    }
  }

  onEnded() {
    this.saveCurrentPosition(true);
    if (this.playlistIndex >= 0 && this.playlistIndex < this.playlist.length - 1) {
      this.playNext();
    }
  }

  onPlayStateChange(isPlaying) {
    const playUse = this.playIcon.querySelector('use');
    if (isPlaying) {
      if (playUse) playUse.setAttribute('href', '#n-pause');
      this.bigPlay.classList.remove('show');
    } else {
      if (playUse) playUse.setAttribute('href', '#n-play');
      this.bigPlay.classList.add('show');
    }
  }

  onTimeUpdate() {
    if (this.isScrubbing || !this.video.duration) return;
    const pct = (this.video.currentTime / this.video.duration) * 100;
    this.progress.style.width = `${pct}%`;
    this.scrubber.style.left = `${pct}%`;
    this.currentTimeEl.textContent = this.formatTime(this.video.currentTime);

    if (Math.floor(this.video.currentTime) % 4 === 0) {
      this.saveCurrentPosition();
    }
  }

  onBufferUpdate() {
    if (!this.video.duration || !this.video.buffered.length) return;
    const bufferedEnd = this.video.buffered.end(this.video.buffered.length - 1);
    const pct = (bufferedEnd / this.video.duration) * 100;
    this.buffer.style.width = `${pct}%`;
  }

  onMetadataLoaded() {
    this.durationTimeEl.textContent = this.formatTime(this.video.duration);
    this.onBufferUpdate();
  }

  startScrub(e) {
    this.isScrubbing = true;
    this.scrub(e);
  }

  scrub(e) {
    const rect = this.timeline.getBoundingClientRect();
    const pos = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    this.progress.style.width = `${pos * 100}%`;
    this.scrubber.style.left = `${pos * 100}%`;
    if (this.video.duration) {
      this.video.currentTime = pos * this.video.duration;
    }
  }

  updateTooltip(e) {
    if (!this.video.duration) return;
    const rect = this.timeline.getBoundingClientRect();
    const pos = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const targetSec = pos * this.video.duration;
    
    this.tooltip.style.left = `${e.clientX - rect.left}px`;
    this.tooltip.textContent = this.formatTime(targetSec);
    this.tooltip.style.display = 'block';
  }

  resetIdleTimer() {
    this.overlay.classList.remove('idle');
    clearTimeout(this.idleTimer);
    if (!this.video.paused && this.overlay.scrollTop < 60) {
      this.idleTimer = setTimeout(() => {
        if (this.overlay.scrollTop < 60) {
          this.overlay.classList.add('idle');
        }
      }, 3500);
    }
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

  saveCurrentPosition(completed = false) {
    if (!this.currentVideo || !this.video.duration) return;
    const time = completed ? 0 : this.video.currentTime;
    const pct = completed ? 100 : (this.video.currentTime / this.video.duration) * 100;
    
    let list = JSON.parse(localStorage.getItem('nira_continue_watching') || '[]');
    list = list.filter(item => item.id !== this.currentVideo.id);

    if (!completed && pct > 2 && pct < 95) {
      list.unshift({
        id: this.currentVideo.id,
        title: this.currentVideo.title,
        video: this.currentVideo,
        time: time,
        duration: this.video.duration,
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
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    window.niraPlayer = new NiraPlayer();
  });
} else {
  window.niraPlayer = new NiraPlayer();
}
