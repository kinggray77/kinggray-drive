// Unified terrain/ground sampler. Combines raw analytic terrain, road
// flattening, river depth and surface classification for every consumer.

import { Vector3 } from 'three';
import { rawHeight, rawSlope } from './HeightField.js';
import { RoadNetwork } from './RoadNetwork.js';
import {
  WORLD, FORD, clamp, lerp, smoothstep, riverProximity,
  valleyShiftX, riverCenterX,
} from './Geo.js';
import { fieldAt, VILLAGE, POIS } from './WorldLayout.js';
import { SURFACES } from './Surfaces.js';

const FALLBACK = { surface: 'grass', label: 'Grassland', grip: 0.54 };

export class TerrainSampler {
  constructor(roads = null) {
    this.roads = roads || new RoadNetwork();
    this._vis = { h: 0, raw: 0, hit: null, roadWeight: 0, onRoad: false, dist: 0 };
  }

  raw(x, z) {
    return rawHeight(x, z);
  }

  // Height used for rendering terrain and walking on it. Flattened under roads
  // (not under bridges) with a smooth shoulder blend.
  terrainInfo(x, z, out = this._vis) {
    const raw = rawHeight(x, z);
    const hit = this.roads.nearestRoad(x, z);
    let h = raw;
    let weight = 0;
    if (hit && !hit.seg.bridge) {
      const edge = hit.seg.halfWidth + 0.5;
      const outer = hit.seg.halfWidth + hit.seg.blendWidth;
      weight = 1 - smoothstep(edge, outer, hit.dist);
      if (weight > 0) h = lerp(raw, hit.y, weight);
    }
    out.h = h;
    out.raw = raw;
    out.hit = hit;
    out.roadWeight = weight;
    out.dist = hit ? hit.dist : Infinity;
    return out;
  }

  heightAt(x, z) {
    const raw = rawHeight(x, z);
    const hit = this.roads.nearestRoad(x, z);
    if (hit && !hit.seg.bridge) {
      const edge = hit.seg.halfWidth + 0.5;
      const outer = hit.seg.halfWidth + hit.seg.blendWidth;
      const w = 1 - smoothstep(edge, outer, hit.dist);
      if (w > 0) return lerp(raw, hit.y, w);
    }
    return raw;
  }

  normalAt(x, z, target = new Vector3(), eps = 1.5) {
    const hl = this.heightAt(x - eps, z);
    const hr = this.heightAt(x + eps, z);
    const hd = this.heightAt(x, z - eps);
    const hu = this.heightAt(x, z + eps);
    target.set(hl - hr, 2 * eps, hd - hu).normalize();
    return target;
  }

  // Physics ground query. Fills `out` (allocates if omitted) and returns it.
  sampleGround(x, z, out = null) {
    if (!out) out = {};
    const raw = rawHeight(x, z);
    const hit = this.roads.nearestRoadCopy(x, z);

    let y;
    let surface = 'grass';
    let onRoad = false;
    let onBridge = false;
    let roadId = null;
    let roadName = null;
    let roadKind = null;
    let roadDist = Infinity;
    let roadHalfWidth = 0;

    if (hit) {
      roadDist = hit.dist;
      roadHalfWidth = hit.seg.halfWidth;
      if (hit.dist <= hit.seg.halfWidth + 0.06) {
        onRoad = true;
        onBridge = hit.seg.bridge;
        y = hit.y + 0.075;
        surface = hit.seg.surface;
        roadId = hit.seg.roadId;
        roadName = hit.seg.road.name;
        roadKind = hit.seg.kind;
      }
    }

    if (!onRoad) {
      if (hit && !hit.seg.bridge) {
        const edge = hit.seg.halfWidth + 0.5;
        const outer = hit.seg.halfWidth + hit.seg.blendWidth;
        const w = 1 - smoothstep(edge, outer, hit.dist);
        y = w > 0 ? lerp(raw, hit.y, w) : raw;
      } else {
        y = raw;
      }

      const prox = riverProximity(x, z);
      const wet = prox.active > 0.2 && prox.dist < prox.halfWidth * 2.6;
      if (wet && raw < WORLD.waterLevel - 0.22) {
        // Deep river: buoyant wading cap + heavy drag; visual wheels sit in the water.
        y = Math.max(y, WORLD.waterLevel - 0.52);
        surface = 'water';
      } else if (wet) {
        surface = raw < WORLD.waterLevel + 0.9 ? 'dirt' : 'gravel';
      } else {
        const field = fieldAt(x, z);
        const slope = rawSlope(x, z, 2.5);
        if (slope > 0.62) surface = 'rock';
        else if (field) {
          if (field.field.kind === 'plowed') surface = 'mud';
          else if (field.field.kind === 'lavender') surface = 'grass';
          else surface = 'grassy';
        } else if (raw < 70 && prox.dist < prox.halfWidth * 4.2 && prox.active > 0.4) {
          surface = 'dirt';
        }
        // Scattered muddy hollows near water and forest edges.
        if (surface === 'dirt') {
          const mudPatch = Math.sin((x + 37) * 0.031) * Math.sin((z - 91) * 0.027);
          if (mudPatch > 0.82) surface = 'mud';
        }
      }
    }

    // Normalise "grassy" placeholder.
    if (surface === 'grassy') surface = 'grass';
    const info = SURFACES[surface] || SURFACES.grass;
    out.x = x;
    out.z = z;
    out.y = y;
    out.raw = raw;
    out.surface = surface;
    out.surfaceInfo = info;
    out.onRoad = onRoad;
    out.onBridge = onBridge;
    out.roadId = roadId;
    out.roadName = roadName;
    out.roadKind = roadKind;
    out.roadDist = roadDist;
    out.roadHalfWidth = roadHalfWidth;
    out.roadHit = hit;
    out.inWater = surface === 'water' || (onRoad && surface === 'water');
    out.field = fieldAt(x, z);
    return out;
  }

  // Raw nearest road segment within blend range (fast, for signs/props).
  nearestRoad(x, z, opts = null) {
    return this.roads.nearestRoadCopy(x, z, opts);
  }

  // Human-readable location for the HUD.
  locationAt(x, z, y = null) {
    const h = y === null ? this.heightAt(x, z) : y;
    const hit = this.roads.nearestRoad(x, z);
    const g = this.sampleGround(x, z);
    if (g.onRoad && g.roadName) return g.roadName;
    if (hit && hit.dist < hit.seg.halfWidth + 2.2) return hit.seg.road.name;
    // Landmark-specific neighbourhoods first.
    if (Math.hypot(x - FORD.x, z - FORD.z) < 75) return 'Old Mill Ford';
    for (const poi of POIS) {
      if (poi.id === 'whisper-pines' && Math.hypot(x - poi.x, z - poi.z) < 150) return 'Whisper Pines';
      if (poi.id === 'old-mill-ford') continue;
      if (Math.hypot(x - poi.x, z - poi.z) < poi.radius * 0.9) return poi.name;
    }
    const vd = Math.hypot(x - VILLAGE.center[0], z - VILLAGE.center[1]);
    if (vd < VILLAGE.radius) return "Alder's Rest";
    const fld = fieldAt(x, z);
    if (fld) return fld.field.name;
    const prox = riverProximity(x, z);
    if (prox.active > 0.3 && prox.dist < prox.halfWidth + 38) return 'Mirrorwater River';
    if (h > 195) return 'Aurelia Range';
    const vx = x - valleyShiftX(z);
    if (Math.abs(vx) > 620 || z < -420) return 'Aurelia Foothills';
    return 'Aurelia Valley';
  }

  // Surface the car is currently driving on (for fast display).
  surfaceLabel(sample) {
    return sample.surfaceInfo ? sample.surfaceInfo.label : 'Unknown';
  }
}
