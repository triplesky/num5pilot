import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BELL_DEFS,
  SHRINE_GATE,
  TORII_GATES,
  TOTAL_BELLS,
  U_FINISH,
  U_MIN,
  formatFlightTime,
  getFinishHeadline,
  getPathPoint,
  getPathYaw,
  nearestPathSample,
} from './spline';
import { groundHeightAt } from './terrain';
import { FlightController } from './flight';

test('spline has 26 golden bells and 9 torii gates placed along the valley course', () => {
  assert.equal(TOTAL_BELLS, 26);
  assert.equal(BELL_DEFS.length, 26);
  assert.equal(TORII_GATES.length, 9);

  const fc = new FlightController();
  assert.equal(fc.bells.length, 26);
  for (const bell of fc.bells) {
    const nearest = nearestPathSample(bell.x, bell.z);
    assert.ok(nearest.d < 12, `Bell ${bell.index} too far from spline: ${nearest.d}`);
  }
});

test('terrain ground height is finite everywhere along the flight spline and overlook', () => {
  for (let u = U_MIN; u <= 34; u += 0.5) {
    const p = getPathPoint(u);
    const gy = groundHeightAt(p.x, p.z);
    assert.ok(Number.isFinite(gy), `Ground height NaN at u=${u}`);
    // Plane path should stay above terrain at all spline points
    assert.ok(p.y > gy - 0.5, `Path dips below ground at u=${u}: pathY=${p.y}, groundY=${gy}`);
  }
  assert.ok(Math.abs(groundHeightAt(125, -278) - 26) < 0.5);
  assert.ok(SHRINE_GATE.y > groundHeightAt(SHRINE_GATE.x, SHRINE_GATE.z) + 5);
  assert.ok(SHRINE_GATE.r >= 13);
});

test('flight controller transitions cleanly through title -> playing -> paused -> gameover -> restart', () => {
  let started = 0;
  let finished = 0;
  const fc = new FlightController({
    onStart: () => {
      started++;
    },
    onFinish: () => {
      finished++;
    },
  });

  assert.equal(fc.gameState, 'title');
  assert.equal(fc.snapshot.u, U_MIN);

  // Idle tick in title stays in title and keeps plane hovering
  fc.step(0.016, { climb: 0, turn: 0, boost: false, anyPressed: false });
  assert.equal(fc.gameState, 'title');
  assert.equal(fc.snapshot.u, U_MIN);

  // Any input starts flight
  fc.step(0.016, { climb: 0, turn: 0, boost: false, anyPressed: true });
  assert.equal(fc.gameState, 'playing');
  assert.equal(started, 1);

  // Advance with boost for 4.5 seconds (smooth takeoff ramp from u=-4)
  for (let i = 0; i < 150; i++) {
    fc.step(0.03, { climb: 0, turn: 0.4, boost: true, anyPressed: true });
  }
  assert.ok(fc.snapshot.u > U_MIN + 1.5, 'Plane advances along valley spline');
  assert.ok(fc.time > 4.0, 'Timer accumulates during flight');

  // Pause freezes progress
  const uPaused = fc.snapshot.u;
  fc.togglePause();
  assert.equal(fc.gameState, 'paused');
  fc.step(0.05, { climb: 1, turn: -1, boost: true, anyPressed: true });
  assert.equal(fc.snapshot.u, uPaused);

  fc.resume();
  assert.equal(fc.gameState, 'playing');

  // Flying through first bell collects it
  const firstBell = fc.bells[0];
  fc.snapshot.u = firstBell.u;
  getPathPoint(firstBell.u, fc.snapshot.base);
  fc.x = 0;
  fc.y = 0.5;
  fc.step(0.016, { climb: 0, turn: 0, boost: false, anyPressed: true });
  assert.equal(firstBell.got, true);
  assert.equal(fc.collectedCount, 1);

  // Reaching U_FINISH triggers gameover
  fc.snapshot.u = U_FINISH + 0.1;
  fc.step(0.016, { climb: 0, turn: 0, boost: false, anyPressed: true });
  assert.equal(fc.gameState, 'gameover');
  assert.equal(finished, 1);

  // Restart returns cleanly to title
  fc.restart(false);
  assert.equal(fc.gameState, 'title');
  assert.equal(fc.collectedCount, 0);
  assert.equal(fc.bells[0].got, false);
});

test('camera rig produces finite coordinates and cycles 3 modes', () => {
  const fc = new FlightController();
  fc.startPlay();
  const snap = fc.step(0.016, { climb: 0.5, turn: 0.5, boost: true, anyPressed: true });
  const cam = fc.rig.compute(0.016, snap, 1.2);
  assert.ok(Number.isFinite(cam.position.x));
  assert.ok(Number.isFinite(cam.position.y));
  assert.ok(Number.isFinite(cam.position.z));
  assert.ok(cam.fov >= 40 && cam.fov < 75);
  assert.equal(fc.rig.cycleMode(), 1);
  assert.equal(fc.rig.cycleMode(), 2);
  assert.equal(fc.rig.cycleMode(), 0);
  assert.ok(Math.abs(getPathYaw(0)) >= 0);
});

test('formatting and finish headline helpers match expected copy', () => {
  assert.equal(formatFlightTime(0), '0:00');
  assert.equal(formatFlightTime(75), '1:15');
  assert.equal(getFinishHeadline(26), 'Every single bell');
  assert.equal(getFinishHeadline(20), 'A fine morning flight');
  assert.equal(getFinishHeadline(10), 'Home with the sun');
});
