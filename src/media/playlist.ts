import type { Mode, Track } from './model';

export type Selection = 'start' | 'ended' | 'failed' | 'next' | 'previous' | 'restart' | 'select';

function randomTrack(items: Track[], last: Track | undefined): Track | undefined {
  const others = items.filter(item => item.id !== last?.id && item.url !== last?.url);
  const pool = others.length ? others : items.filter(item => item.id !== last?.id);
  return pool.length ? pool[Math.floor(Math.random() * pool.length)] : items[0];
}

export class Playlist {
  private failed = new Set<string>();
  private history: string[] = [];
  private last?: Track;

  reset() {
    this.failed.clear();
    this.history = [];
    this.last = undefined;
  }

  choose(items: Track[], mode: Mode, how: Selection, requested?: string): Track | undefined {
    if (how === 'ended' && (mode === 'once' || mode === 'randomOnce')) return;
    if (how === 'failed' && this.last) this.failed.add(this.last.url);
    if (how !== 'failed' && how !== 'ended') this.failed.clear();
    const pool = items.filter(item => !this.failed.has(item.url));
    if (!pool.length) return;
    const choice = this.pick(items, pool, mode, how, requested);
    if (!choice) return;
    if (how !== 'previous' && this.last && choice.id !== this.last.id) {
      this.history.push(this.last.id);
      if (this.history.length > 100) this.history.shift();
    }
    this.last = choice;
    return choice;
  }

  private pick(items: Track[], pool: Track[], mode: Mode, how: Selection, requested?: string) {
    if (how === 'select') return pool.find(item => item.id === requested);
    if (how === 'restart' || (how === 'ended' && mode === 'repeat')) {
      return pool.find(item => item.id === this.last?.id) ?? pool[0];
    }
    const shuffle = mode === 'random' || mode === 'randomOnce';
    if (how === 'previous' && shuffle) {
      while (this.history.length) {
        const id = this.history.pop();
        const previous = pool.find(item => item.id === id);
        if (previous && previous.id !== this.last?.id) return previous;
      }
    }
    if (shuffle && how !== 'previous') return randomTrack(pool, this.last);
    if (how === 'start') return pool[0];
    const index = items.findIndex(item => item.id === this.last?.id);
    if (how === 'previous') return pool.filter(item => items.indexOf(item) < index).at(-1) ?? pool.at(-1);
    const next = pool.find(item => items.indexOf(item) > index);
    if ((how === 'ended' || how === 'failed') && mode === 'sequence') return next;
    return next ?? pool[0];
  }
}
