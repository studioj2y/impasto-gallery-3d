export class GalleryAudioManager {
  private audio: HTMLAudioElement;
  private targetVolume = 0.42;
  private fadeRaf: number | null = null;
  private playing = false;
  private pausedByVisibility = false;
  private pendingAutoplay = false;
  private unlockInFlight = false;
  private onStateChange?: (playing: boolean) => void;
  private handleVisibilityChange: () => void;
  private handleFirstGesture: (e: Event) => void;

  constructor(src: string, onStateChange?: (playing: boolean) => void) {
    this.audio = new Audio(src);
    this.audio.loop = true;
    this.audio.preload = 'metadata';
    this.audio.volume = 0;
    this.onStateChange = onStateChange;

    this.audio.addEventListener('pause', () => {
      if (this.playing && !this.pausedByVisibility && this.audio.volume <= 0.005) {
        this.playing = false;
        this.onStateChange?.(false);
      }
    });

    // Unlock default-on BGM on the first user gesture when browser blocks immediate autoplay
    this.handleFirstGesture = (e: Event) => {
      if (!this.pendingAutoplay || this.playing || this.unlockInFlight) return;
      if (e.target instanceof Element && e.target.closest('#btn-bgm')) return;
      this.unlockInFlight = true;
      void this.play(1400, true).then((ok) => {
        this.unlockInFlight = false;
        if (ok) this.clearPendingAutoplay();
      });
    };

    // Auto-pause when tab is backgrounded and smoothly resume when user returns
    this.handleVisibilityChange = () => {
      if (document.hidden) {
        if (this.playing) {
          this.pausedByVisibility = true;
          if (this.fadeRaf !== null) {
            cancelAnimationFrame(this.fadeRaf);
            this.fadeRaf = null;
          }
          this.audio.volume = 0;
          this.audio.pause();
        }
      } else if (this.pausedByVisibility) {
        this.pausedByVisibility = false;
        if (this.playing) {
          this.audio.play()
            .then(() => this.fadeTo(this.targetVolume, 900))
            .catch(() => {
              this.playing = false;
              this.onStateChange?.(false);
            });
        }
      }
    };
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
  }

  get isPlaying(): boolean {
    return this.playing;
  }

  async startDefault(): Promise<boolean> {
    this.audio.preload = 'auto';
    const ok = await this.play(1600, true);
    if (ok) return true;
    this.armAutoplayOnFirstGesture();
    return false;
  }

  async toggle(): Promise<boolean> {
    if (this.playing) {
      this.pause();
      return false;
    }
    return this.play();
  }

  async play(fadeMs = 1300, silentOnBlock = false): Promise<boolean> {
    try {
      await this.audio.play();
      this.clearPendingAutoplay();
      this.playing = true;
      this.onStateChange?.(true);
      this.fadeTo(this.targetVolume, fadeMs);
      return true;
    } catch (err) {
      if (!silentOnBlock) {
        console.warn('BGM playback blocked or failed:', err);
      }
      this.playing = false;
      this.onStateChange?.(false);
      return false;
    }
  }

  pause() {
    this.clearPendingAutoplay();
    this.pausedByVisibility = false;
    if (!this.playing) return;
    this.playing = false;
    this.onStateChange?.(false);
    this.fadeTo(0, 550, () => {
      if (!this.playing) this.audio.pause();
    });
  }

  dispose() {
    this.clearPendingAutoplay();
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    if (this.fadeRaf !== null) {
      cancelAnimationFrame(this.fadeRaf);
      this.fadeRaf = null;
    }
    this.playing = false;
    this.pausedByVisibility = false;
    this.audio.pause();
    this.audio.src = '';
  }

  private armAutoplayOnFirstGesture() {
    if (this.pendingAutoplay) return;
    this.pendingAutoplay = true;
    const opts: AddEventListenerOptions = { capture: true, passive: true };
    window.addEventListener('pointerdown', this.handleFirstGesture, opts);
    window.addEventListener('click', this.handleFirstGesture, opts);
    window.addEventListener('keydown', this.handleFirstGesture, opts);
    window.addEventListener('touchend', this.handleFirstGesture, opts);
  }

  private clearPendingAutoplay() {
    if (!this.pendingAutoplay) return;
    this.pendingAutoplay = false;
    const opts: AddEventListenerOptions = { capture: true };
    window.removeEventListener('pointerdown', this.handleFirstGesture, opts);
    window.removeEventListener('click', this.handleFirstGesture, opts);
    window.removeEventListener('keydown', this.handleFirstGesture, opts);
    window.removeEventListener('touchend', this.handleFirstGesture, opts);
  }

  private fadeTo(target: number, durationMs: number, onDone?: () => void) {
    if (this.fadeRaf !== null) {
      cancelAnimationFrame(this.fadeRaf);
      this.fadeRaf = null;
    }
    const startVol = this.audio.volume;
    const startTime = performance.now();

    const step = (now: number) => {
      const t = Math.min(1, (now - startTime) / Math.max(1, durationMs));
      // Smooth ease-out curve
      const eased = 1 - Math.pow(1 - t, 2);
      this.audio.volume = Math.max(0, Math.min(1, startVol + (target - startVol) * eased));
      if (t < 1) {
        this.fadeRaf = requestAnimationFrame(step);
      } else {
        this.fadeRaf = null;
        onDone?.();
      }
    };
    this.fadeRaf = requestAnimationFrame(step);
  }
}
