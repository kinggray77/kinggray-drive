// World orchestrator: owns roads, terrain streaming, water, sky, scatter,
// settlements and the unified collider cache.

import * as THREE from 'three';
import { RoadNetwork } from './RoadNetwork.js';
import { TerrainSampler } from './TerrainSampler.js';
import { Terrain } from './Terrain.js';
import { RoadMeshes } from './RoadMeshes.js';
import { Water } from './Water.js';
import { Sky } from './Sky.js';
import { Scatter } from './Scatter.js';
import { Settlements } from './Settlements.js';
import { POIS, DISTRICT, VILLAGE } from './WorldLayout.js';
import { clamp } from './Geo.js';

const pause = (ms = 0) => new Promise((r) => setTimeout(r, ms));

export class World {
  constructor(scene, settings, rendererWrapper) {
    this.scene = scene;
    this.settings = settings;
    this.rendererWrapper = rendererWrapper;
    this.textures = []; // populated by subsystems

    this.roads = new RoadNetwork();
    this.sampler = new TerrainSampler(this.roads);
    this.sky = new Sky(scene, settings);
    this.terrain = null;
    this.roadMeshes = null;
    this.water = null;
    this.scatter = null;
    this.settlements = null;
    this.staticColliders = [];
    this._colCache = [];
    this._colPos = { x: 1e9, z: 1e9 };
    this._colTimer = 0;
    this.built = false;
  }

  getStartPose() {
    return this.roads.getStartPose();
  }

  async buildInitial(progress, cameraTarget) {
    const report = (label, frac) => { if (progress) progress(label, clamp(frac, 0, 1)); };
    const raw = this.rendererWrapper.renderer;
    const cam = cameraTarget || new THREE.Vector3(-326, 60, 610);
    report('Charting roads & valleys', 0.06);
    await pause(30);

    // Terrain streaming + quadtree generation.
    this.terrain = new Terrain(this.scene, this.sampler, this.settings, this.rendererWrapper);
    report('Sculpting Aurelia Valley', 0.12);
    await this.terrain.buildInitial(cam, (p) => report('Sculpting Aurelia Valley', 0.12 + p * 0.42));
    report('Paving Kingsway & Ridgeline Pass', 0.56);
    await pause(20);
    this.roadMeshes = new RoadMeshes(this.scene, this.roads, this.settings, this.rendererWrapper, this.sampler);
    this.water = new Water(this.scene, this.settings);
    report('Raising Alder\'s Rest', 0.66);
    await pause(20);
    this.settlements = new Settlements(this.scene, this.sampler, this.settings, this.rendererWrapper);
    report('Planting Whisper Pines', 0.72);
    await pause(20);
    this.scatter = new Scatter(this.scene, this.sampler, this.settings);
    await this.scatter.buildInitial(cam, (p) => report('Planting Whisper Pines', 0.72 + p * 0.2));
    report('Tuning sky & reflections', 0.94);
    await pause(16);

    this.staticColliders = this.roadMeshes.colliders.concat(this.settlements.colliders);
    this.sky.bindRenderer(raw);
    this.sky.onEnvUpdated = (tex) => { if (this.onEnvUpdated) this.onEnvUpdated(tex); };
    this.sky.update(0.016, cam, cam, true);
    this.water.update(0.016, this.sky);
    report('Ready', 1);
    this.built = true;
  }

  // Re-apply all graphics-related settings live.
  applyGraphics() {
    if (this.terrain) this.terrain.applyQuality();
    if (this.scatter) {
      this.scatter.applyQuality();
      this.scatter.applyShadows();
    }
    if (this.sky) this.sky.applyQuality();
    this._colPos.x = 1e9;
  }

  applyTime() {
    this.sky.setTime(this.settings.get('timeOfDay'));
    this._envDirty = true;
  }

  applyWeather() {
    this.sky.applyWeatherMode(this.settings.get('weather'), true);
    this._envDirty = true;
  }

  update(dt, camera, playerPos) {
    if (!this.built) return;
    // Time-of-day & weather settings can be changed from the UI.
    const s = this.settings;
    if (s.get('weather') !== this.sky.weatherMode) this.sky.applyWeatherMode(s.get('weather'), false);
    this.sky.update(dt, camera.position, playerPos);
    this.water.update(dt, this.sky);
    this.terrain._wetness = this.sky.wetness;
    this.terrain.update(playerPos, dt);
    this.roadMeshes.updateWetness(this.sky.wetness);
    this.scatter.update(playerPos, dt);
    this.settlements.update(dt);
    this.updateColliderCache(playerPos.x, playerPos.z, dt);
  }

  updateColliderCache(x, z, dt = 0) {
    this._colTimer -= dt;
    const moved = (x - this._colPos.x) ** 2 + (z - this._colPos.z) ** 2 > 36;
    if (!moved && this._colTimer > 0) return this._colCache;
    this._colPos.x = x; this._colPos.z = z;
    this._colTimer = 0.35;
    const out = [];
    const R = 60, R2 = R * R;
    const statics = this.staticColliders;
    for (let i = 0; i < statics.length; i++) {
      const c = statics[i];
      if (c.type === 'seg') {
        const mx = (c.ax + c.bx) * 0.5 - x, mz = (c.az + c.bz) * 0.5 - z;
        if (mx * mx + mz * mz < (R + 20) * (R + 20)) out.push(c);
      } else {
        const dx = c.x - x, dz = c.z - z;
        if (dx * dx + dz * dz < R2) out.push(c);
      }
    }
    if (this.scatter) {
      const dyn = this.scatter.nearbyColliders;
      for (let i = 0; i < dyn.length; i++) out.push(dyn[i]);
    }
    this._colCache = out;
    return out;
  }

  getColliders() {
    return this._colCache;
  }

  // Named teleport destinations (world map / debug).
  getDestinations() {
    const list = [];
    for (const poi of POIS) {
      list.push({ id: poi.id, name: poi.name, x: poi.x, z: poi.z });
    }
    return list;
  }

  getPoseAtDestination(id) {
    // Fractions are the nearest approach of each road to its landmark, so a
    // teleport lands inside the discovery radius with the landmark in view.
    const anchors = {
      'alder-rest': ['alder-lane', 0.42],
      'mirrorwater': ['kingsway', 0.985],
      'old-mill-ford': ['old-mill-trail', 0.13],
      'eagles-rest': ['ridgeline-pass', 0.975],
      'whisper-pines': ['old-mill-trail', 0.39],
      'start': ['kingsway', null],
    };
    if (id === 'start' || !anchors[id]) return this.getStartPose();
    const [roadId, frac] = anchors[id];
    const road = this.roads.roadById.get(roadId);
    if (!road) return this.getStartPose();
    const s = frac === null ? 0 : frac * road.length;
    const p = this.roads.getPoseOnRoad(roadId, s);
    // Offset into right-hand lane.
    const sample = road.samples[Math.round(clamp(s / road.length, 0, 1) * (road.sampleCount - 1))];
    const lane = road.halfWidth > 4 ? 2.1 : road.halfWidth > 3 ? 1.3 : 0;
    return {
      x: p.x + sample.rx * lane, z: p.z + sample.rz * lane,
      y: sample.y, yaw: p.yaw, roadId, s,
    };
  }

  getStats() {
    return {
      roads: this.roads.stats,
      terrain: this.terrain ? this.terrain.getStats() : null,
      scatter: this.scatter ? {
        trees: this.scatter.stats.trees, rocks: this.scatter.stats.rocks,
        bushes: this.scatter.stats.bushes, grass: this.scatter.stats.grass,
        cells: this.scatter.stats.cells, pending: this.scatter.budget ? 0 : 0,
        pendingCells: this.scatter.pendingCellsLeft || 0,
      } : null,
      settlements: this.settlements ? this.settlements.getStats() : null,
      colliders: this._colCache.length,
      staticColliders: this.staticColliders.length,
      time: this.sky.time,
      weather: { cloudiness: this.sky.cloudiness, rain: this.sky.rainAmount, wetness: this.sky.wetness, mode: this.sky.weatherMode },
      daylight: this.sky.daylight,
    };
  }
}
