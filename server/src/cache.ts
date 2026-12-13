/** Tiny LRU cache so repeated lookups don't hit the public OSM services again. */
export class LruCache<V> {
  private map = new Map<string, V>();
  constructor(private readonly max = 500) {}

  get(key: string): V | undefined {
    const v = this.map.get(key);
    if (v !== undefined) {
      this.map.delete(key);
      this.map.set(key, v);
    }
    return v;
  }

  set(key: string, value: V): void {
    this.map.delete(key);
    this.map.set(key, value);
    if (this.map.size > this.max) {
      this.map.delete(this.map.keys().next().value!);
    }
  }
}
