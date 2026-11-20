import * as Phaser from 'phaser';
import { BaseScene, type SceneData } from '@/game/core/BaseScene';
import { PLACE_NAMES, START, STORY, type Location } from '../data/story';
import { TUNING } from '../data/tuning';
import { apply, endingScore, itemsText, newState, pickBranch, visibleChoices, type StoryState } from '../entities/StoryState';

type Actor = Phaser.GameObjects.Image;

/**
 * Base for every location: draws its scenery, then walks the story graph with this.dialog().
 * When the next node belongs to another location, it fades out and starts that scene with the story state.
 */
export abstract class LocationScene extends BaseScene {
  protected abstract readonly location: Location;
  protected abstract readonly melody: number[];
  /** Build the location: background, actors (register speakers with this.actor()). */
  protected abstract drawScenery(): void;
  /** Ambient motion every frame (dt-based, no allocation). */
  protected ambient(_dt: number): void {}
  /** React to a story beat in this location (lamp lights up, ship turns…). */
  protected onNode(_id: string): void {}

  protected state: StoryState = newState();
  private actors = new Map<string, Actor>();
  private stopMusic: (() => void) | null = null;

  protected actor(speaker: string, img: Actor): Actor {
    this.actors.set(speaker, img);
    return img;
  }

  protected onCreate(data?: SceneData): void {
    this.state = (data?.state as StoryState | undefined) ?? newState();
    this.actors = new Map();
    this.drawScenery();
    this.cameras.main.fadeIn(TUNING.fadeMs, 0, 0, 0);
    this.stat('place', PLACE_NAMES[this.location]);
    this.stat('courage', this.state.courage);
    this.stat('items', itemsText(this.state));
    this.stopMusic = this.sfx.sequence(
      this.melody.map((f, i) => ({ freq: f || null, beats: i % 4 === 3 ? 1 : 0.5 })),
      { bpm: 84, type: 'sine', volume: TUNING.music.volume, loop: true },
    );
    void this.run((data?.node as string | undefined) ?? START);
  }

  protected onUpdate(_time: number, dt: number): void {
    this.ambient(dt);
  }

  protected onShutdown(): void {
    this.stopMusic?.();
    this.stopMusic = null;
  }

  private async run(startId: string): Promise<void> {
    let id: string | undefined = startId;
    while (id && !this.ended) {
      const node: (typeof STORY)[string] | undefined = STORY[id];
      if (!node) throw new Error(`[story] missing node "${id}"`);
      if (node.location !== this.location) { this.travel(node.location, id); return; }

      this.state.steps++;
      this.feedback(apply(this.state, node));
      const speaker = node.speaker && this.actors.get(node.speaker);
      if (speaker) this.fx.pulse(speaker, TUNING.feel.speakerPulse);
      this.onNode(id);

      const choices = visibleChoices(this.state, node);
      const picked = await this.dialog({
        speaker: node.speaker === 'Narrator' ? undefined : node.speaker,
        text: node.text,
        choices: choices.length ? choices.map((c) => ({ id: c.id, label: c.label })) : undefined,
      });
      if (this.ended || !this.scene.isActive()) return;
      this.sfx.play('click');
      if (node.end) { this.finish(node.end); return; }
      if (choices.length) {
        const c = choices.find((x) => x.id === picked) ?? choices[0];
        this.feedback(apply(this.state, c));
        id = c.next;
      } else {
        id = node.branch ? pickBranch(this.state, node.branch) : node.next;
      }
    }
  }

  /** Visible + audible reward for every story effect. */
  private feedback(lines: string[]): void {
    if (!lines.length) return;
    lines.forEach((l, i) => this.fx.popText(this.W / 2, this.H * 0.32 - i * 34, l, { color: l.startsWith('Lost') ? '#ff9b9b' : '#ffe08a', size: 28 }));
    this.sfx.play(lines.some((l) => l.startsWith('Lost')) ? 'hit' : 'collect');
    this.fx.burst(this.W / 2, this.H * 0.32, { color: 0xffe08a, count: TUNING.feel.rewardBurst, lifespan: TUNING.feel.burstLifespan });
    this.stat('courage', this.state.courage);
    this.stat('items', itemsText(this.state));
  }

  private travel(to: Location, node: string): void {
    this.sfx.noise({ duration: 0.3, filter: 'lowpass', freq: 600, slideTo: 200, volume: 0.12 });
    this.cameras.main.fadeOut(TUNING.fadeMs, 0, 0, 0);
    this.cameras.main.once(Phaser.Cameras.Scene2D.Events.FADE_OUT_COMPLETE, () => this.scene.start(to, { node, state: this.state }));
  }

  private finish(end: 'good' | 'bittersweet' | 'lost'): void {
    this.gameOver({
      score: endingScore(this.state, end),
      won: end !== 'lost',
      stats: { Ending: end === 'good' ? 'The light shines' : end === 'bittersweet' ? 'A small light' : 'Dark night', Courage: `${this.state.courage}/${TUNING.courageMax}`, Items: itemsText(this.state), Choices: this.state.steps },
    });
  }
}
