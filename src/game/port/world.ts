// @ts-nocheck
// World assembly. Ported 1:1 from the original.
// See README.md in this folder for conventions.
//
// buildWorld() creates the sky, mountains, terrain, cliff, water, rice terraces, village, shrine
// hill, forest, grass, rice shoots, waterfall, wildlife and effects in order (reporting progress),
// bakes the static shadow map, and returns the per-frame update/reset/bake functions.
import * as THREE from 'three';
import { ShadowSystem, makeLeafAtlas, sharedUniforms, smoothstep } from './core';
import { TORII_GATES } from './course';
import { Forest, createGrass, createRiceShoots, placeForest } from './flora';
import { FlightFx, createChimneySmoke, createWaterfall } from './fx';
import { PlanarMirror, createLand, createRiceTerraces, createWater } from './land';
import { createMountains, createSky } from './sky';
import { bakeHeightTextures } from './terrain';
import { buildShrineHill, buildVillage, createCliff } from './village';
import { Cranes, Wildlife } from './wildlife';

/**
 * Builds the whole world, reporting progress through `e(fraction)` (0..1) between the heavy steps.
 * (renderer, scene, progress, hero)
 * Returns { mirror, ground, rice, vil, forest, life, fx, bake(), update(dt, snapshot, camera, forward), reset() }.
 */
export async function buildWorld(i, t, e, n) {
  let s = {},
    r = new ShadowSystem(i),
    o = (s.mirror = new PlanarMirror(i, 960, 540)),
    a = (s.ground = bakeHeightTextures());
  (await e(0.2), t.add(createSky(i)), t.add(createMountains()), await e(0.35), createLand(t));
  let c = createCliff(t);
  await e(0.55);
  let l = createWater(t);
  ((s.rice = createRiceTerraces(t, l)), await e(0.65));
  let h = (s.vil = buildVillage(t, a));
  buildShrineHill(h.I, a, c);
  for (let [p, x] of TORII_GATES.entries())
    for (let _ of [0, 1])
      sharedUniforms.uPosts.value[p * 2 + _].set(
        x.x + Math.cos(x.yaw) * 7.1 * (_ * 2 - 1),
        x.z - Math.sin(x.yaw) * 7.1 * (_ * 2 - 1),
      );
  await e(0.72);
  let u = makeLeafAtlas(),
    d = placeForest(a, h.block, c),
    f = (s.forest = new Forest(i, t, u, d));
  (console.log('trees', d.length),
    await e(0.8),
    createGrass(t, u),
    createRiceShoots(t, u, s.rice.lines),
    createWaterfall(t),
    createChimneySmoke(t, h));
  let g = new Cranes(t, s.rice);
  s.life = new Wildlife(t, h, a);
  let v = (s.fx = new FlightFx(t));
  s.bake = () => {
    (r.bake(t), f.baked());
    for (let p of h.I.baked) t.remove(p);
  };
  let m = new THREE.Vector3();
  return (
    (s.update = (p, x, _, y) => {
      (f.update(_, x.p),
        h.I.update(_, x.p),
        g.update(x.u, sharedUniforms.uTime.value),
        v.update(p, x, x.still),
        r.render(t, m.copy(x.p).setY(x.p.y + 0.6), y));
      let S = _.position.z > 205 && _.position.z < 420 ? 6.6 * smoothstep(228, 250, _.position.z) : 0;
      (_.position.y < 90 || _.position.z < 620) && o.render(t, _, S);
    }),
    (s.reset = () => v.reset()),
    s
  );
}
