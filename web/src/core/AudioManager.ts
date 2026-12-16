export class GalleryAudioManager {
  private audio: HTMLAudioElement;
  private targetVolume = 0.42;
  private fadeRaf: number | null = null;
  private playing = false;
  private pausedByVisibility = false;
  private onStateChange?: (playing: boolean) => void;
  private handleVisibilityChange: () => void;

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

  async toggle(): Promise<boolean> {
    if (this.playing) {
      this.pause();
      return false;
    }
    return this.play();
  }

  async play(): Promise<boolean> {
    try {
      await this.audio.play();
      this.playing = true;
      this.onStateChange?.(true);
      this.fadeTo(this.targetVolume, 1300);
      return true;
    } catch (err) {
      console.warn('BGM playback blocked or failed:', err);
      this.playing = false;
      this.onStateChange?.(false);
      return false;
    }
  }

  pause() {
    this.pausedByVisibility = false;
    if (!this.playing) return;
    this.playing = false;
    this.onStateChange?.(false);
    this.fadeTo(0, 550, () => {
      if (!this.playing) this.audio.pause();
    });
  }

  dispose() {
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
