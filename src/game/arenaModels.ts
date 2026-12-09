import * as THREE from 'three';
import { NPC_ARCHETYPES } from '../shared/arenaConfig.ts';

export interface HumanoidRig {
  group: THREE.Group;
  leftLeg: THREE.Mesh;
  rightLeg: THREE.Mesh;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  torso: THREE.Mesh;
  headGroup: THREE.Group;
  phoneProp: THREE.Mesh;
}

export function buildHumanoidRig(
  archetypeId: number,
  shadowTex: THREE.CanvasTexture,
  castShadow: boolean
): HumanoidRig {
  const arch = NPC_ARCHETYPES[archetypeId % NPC_ARCHETYPES.length];
  const group = new THREE.Group();

  // Contact shadow grounding
  const shadowPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(1.1, 1.1),
    new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.55,
    })
  );
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.position.y = 0.025;
  group.add(shadowPlane);

  const pantsMat = new THREE.MeshStandardMaterial({
    color: arch.pants,
    roughness: 0.85,
    metalness: 0.05,
  });
  const jacketMat = new THREE.MeshStandardMaterial({
    color: arch.jacket,
    roughness: 0.72,
    metalness: 0.08,
  });
  const skinMat = new THREE.MeshStandardMaterial({
    color: arch.skin,
    roughness: 0.65,
    metalness: 0.02,
  });
  const hairMat = new THREE.MeshStandardMaterial({
    color: arch.hair,
    roughness: 0.8,
    metalness: 0.1,
  });

  // Legs (pivoted at hip height y=0.72)
  const legGeo = new THREE.BoxGeometry(0.16, 0.72, 0.18);
  legGeo.translate(0, -0.36, 0);

  const leftLeg = new THREE.Mesh(legGeo, pantsMat);
  leftLeg.position.set(-0.11, 0.72, 0);
  leftLeg.castShadow = castShadow;
  group.add(leftLeg);

  const rightLeg = new THREE.Mesh(legGeo, pantsMat);
  rightLeg.position.set(0.11, 0.72, 0);
  rightLeg.castShadow = castShadow;
  group.add(rightLeg);

  // Torso jacket
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.62, 0.24), jacketMat);
  torso.position.y = 1.03;
  torso.castShadow = castShadow;
  group.add(torso);

  // Collar accent
  const collar = new THREE.Mesh(
    new THREE.CylinderGeometry(0.14, 0.16, 0.08, 8),
    new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.5, metalness: 0.2 })
  );
  collar.position.y = 1.35;
  group.add(collar);

  // Head + Hair/Hat group
  const headGroup = new THREE.Group();
  headGroup.position.y = 1.5;
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.27, 0.26), skinMat);
  head.castShadow = castShadow;
  headGroup.add(head);

  if (arch.hat) {
    const capCrown = new THREE.Mesh(
      new THREE.CylinderGeometry(0.14, 0.15, 0.11, 10),
      hairMat
    );
    capCrown.position.y = 0.15;
    const capBrim = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.03, 0.18), hairMat);
    capBrim.position.set(0, 0.11, 0.12);
    headGroup.add(capCrown, capBrim);
  } else {
    const hair = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.11, 0.28), hairMat);
    hair.position.y = 0.12;
    headGroup.add(hair);
  }
  group.add(headGroup);

  // Arms (pivoted at shoulder y=1.28)
  const armGeo = new THREE.BoxGeometry(0.13, 0.54, 0.14);
  armGeo.translate(0, -0.24, 0);

  const leftArm = new THREE.Group();
  leftArm.position.set(-0.3, 1.28, 0);
  const leftArmMesh = new THREE.Mesh(armGeo, jacketMat);
  leftArmMesh.castShadow = castShadow;
  leftArm.add(leftArmMesh);
  group.add(leftArm);

  const rightArm = new THREE.Group();
  rightArm.position.set(0.3, 1.28, 0);
  const rightArmMesh = new THREE.Mesh(armGeo, jacketMat);
  rightArmMesh.castShadow = castShadow;
  rightArm.add(rightArmMesh);

  // Smartphone prop attached to right hand
  const phoneProp = new THREE.Mesh(
    new THREE.BoxGeometry(0.08, 0.14, 0.02),
    new THREE.MeshStandardMaterial({
      color: '#1e293b',
      emissive: '#38bdf8',
      emissiveIntensity: 1.4,
      roughness: 0.2,
    })
  );
  phoneProp.position.set(-0.04, -0.48, 0.1);
  phoneProp.visible = false;
  rightArm.add(phoneProp);
  group.add(rightArm);

  return { group, leftLeg, rightLeg, leftArm, rightArm, torso, headGroup, phoneProp };
}

export function animateHumanoidRig(
  rig: HumanoidRig,
  state: 'walk' | 'sprint' | 'idle' | 'sit' | 'phone' | 'hack',
  time: number,
  phaseOffset: number
) {
  rig.phoneProp.visible = state === 'phone' || state === 'hack';

  if (state === 'walk' || state === 'sprint') {
    const freq = state === 'sprint' ? 11.5 : 6.2;
    const amp = state === 'sprint' ? 0.72 : 0.45;
    const swing = Math.sin(time * freq + phaseOffset) * amp;
    rig.leftLeg.rotation.x = swing;
    rig.rightLeg.rotation.x = -swing;
    rig.leftArm.rotation.x = -swing * 0.85;
    rig.rightArm.rotation.x = swing * 0.85;
    rig.torso.position.y = 1.03 + Math.abs(Math.cos(time * freq + phaseOffset)) * (state === 'sprint' ? 0.05 : 0.02);
    rig.headGroup.rotation.x = state === 'sprint' ? 0.12 : 0;
  } else if (state === 'phone' || state === 'hack') {
    rig.leftLeg.rotation.x = 0;
    rig.rightLeg.rotation.x = 0;
    rig.leftArm.rotation.x = -0.25;
    rig.rightArm.rotation.x = -1.05 + Math.sin(time * 5 + phaseOffset) * 0.04;
    rig.headGroup.rotation.x = 0.28;
    rig.torso.position.y = 1.03;
  } else if (state === 'sit') {
    rig.leftLeg.rotation.x = -1.35;
    rig.rightLeg.rotation.x = -1.35;
    rig.leftArm.rotation.x = -0.3;
    rig.rightArm.rotation.x = -0.3;
    rig.torso.position.y = 0.75;
    rig.headGroup.rotation.x = 0.05;
  } else {
    rig.leftLeg.rotation.x = 0;
    rig.rightLeg.rotation.x = 0;
    rig.leftArm.rotation.x = Math.sin(time * 1.6 + phaseOffset) * 0.04;
    rig.rightArm.rotation.x = -Math.sin(time * 1.6 + phaseOffset) * 0.04;
    rig.headGroup.rotation.x = Math.sin(time * 0.9 + phaseOffset) * 0.06;
    rig.torso.position.y = 1.03;
  }
}

export function buildFountainGroup(): { group: THREE.Group; waterMesh: THREE.Mesh } {
  const group = new THREE.Group();
  const stoneMat = new THREE.MeshStandardMaterial({
    color: '#475569',
    roughness: 0.78,
    metalness: 0.08,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: '#64748b',
    roughness: 0.45,
    metalness: 0.25,
  });

  // Outer basin step
  const base = new THREE.Mesh(new THREE.CylinderGeometry(3.55, 3.75, 0.32, 16), stoneMat);
  base.position.y = 0.16;
  base.receiveShadow = true;
  base.castShadow = true;
  group.add(base);

  // Outer basin wall rim
  const rim = new THREE.Mesh(new THREE.TorusGeometry(3.25, 0.26, 10, 24), trimMat);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = 0.48;
  rim.castShadow = true;
  group.add(rim);

  // Water pool
  const waterMat = new THREE.MeshPhysicalMaterial({
    color: '#0ea5e9',
    roughness: 0.12,
    metalness: 0.1,
    clearcoat: 1.0,
    opacity: 0.85,
    transparent: true,
  });
  const waterMesh = new THREE.Mesh(new THREE.CylinderGeometry(3.15, 3.15, 0.12, 20), waterMat);
  waterMesh.position.y = 0.38;
  group.add(waterMesh);

  // Center tiered spire
  const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.68, 1.85, 12), stoneMat);
  pillar.position.y = 1.1;
  pillar.castShadow = true;
  group.add(pillar);

  const upperBowl = new THREE.Mesh(new THREE.CylinderGeometry(1.35, 0.55, 0.35, 14), trimMat);
  upperBowl.position.y = 1.85;
  upperBowl.castShadow = true;
  group.add(upperBowl);

  const finial = new THREE.Mesh(
    new THREE.SphereGeometry(0.28, 12, 12),
    new THREE.MeshStandardMaterial({ color: '#eab308', metalness: 0.88, roughness: 0.22 })
  );
  finial.position.y = 2.35;
  group.add(finial);

  return { group, waterMesh };
}

export function buildBenchGroup(): THREE.Group {
  const group = new THREE.Group();
  const woodMat = new THREE.MeshStandardMaterial({ color: '#78350f', roughness: 0.72, metalness: 0.05 });
  const ironMat = new THREE.MeshStandardMaterial({ color: '#18181b', roughness: 0.4, metalness: 0.8 });

  // Cast-iron legs
  [-0.85, 0.85].forEach((x) => {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.48, 0.6), ironMat);
    leg.position.set(x, 0.24, 0);
    leg.castShadow = true;
    const backPost = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.52, 0.08), ironMat);
    backPost.position.set(x, 0.72, -0.26);
    group.add(leg, backPost);
  });

  // Seat planks
  [-0.14, 0.02, 0.18].forEach((z) => {
    const plank = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.06, 0.13), woodMat);
    plank.position.set(0, 0.49, z);
    plank.castShadow = true;
    group.add(plank);
  });

  // Backrest planks
  [0.68, 0.86].forEach((y) => {
    const plank = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.12, 0.06), woodMat);
    plank.position.set(0, y, -0.22);
    plank.castShadow = true;
    group.add(plank);
  });

  return group;
}

export function buildCanopyGroup(width: number, depth: number, height: number): THREE.Group {
  const group = new THREE.Group();
  const steelMat = new THREE.MeshStandardMaterial({ color: '#27272a', metalness: 0.75, roughness: 0.35 });
  const fabricMat = new THREE.MeshStandardMaterial({
    color: '#92400e',
    roughness: 0.85,
    metalness: 0.05,
    side: THREE.DoubleSide,
  });

  const hw = width / 2 - 0.2;
  const hd = depth / 2 - 0.2;
  [
    [-hw, -hd],
    [hw, -hd],
    [-hw, hd],
    [hw, hd],
  ].forEach(([px, pz]) => {
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, height, 8), steelMat);
    col.position.set(px, height / 2, pz);
    col.castShadow = true;
    group.add(col);
  });

  // Roof frame & angled shade fabric (blocks sniper overhead line-of-sight)
  const frame = new THREE.Mesh(new THREE.BoxGeometry(width, 0.16, depth), steelMat);
  frame.position.y = height;
  frame.castShadow = true;
  group.add(frame);

  const roof = new THREE.Mesh(new THREE.BoxGeometry(width + 0.2, 0.08, depth + 0.2), fabricMat);
  roof.position.y = height + 0.1;
  roof.castShadow = true;
  roof.receiveShadow = true;
  group.add(roof);

  return group;
}

export function buildTreeGroup(scale: number, tintOffset: number): THREE.Group {
  const group = new THREE.Group();
  const trunkMat = new THREE.MeshStandardMaterial({ color: '#451a03', roughness: 0.9, metalness: 0.02 });
  const leafColor = new THREE.Color('#166534').offsetHSL(tintOffset * 0.03, 0, tintOffset * 0.03);
  const leafMat = new THREE.MeshStandardMaterial({ color: leafColor, roughness: 0.82, metalness: 0.02 });

  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.34, 2.5, 8), trunkMat);
  trunk.position.y = 1.25;
  trunk.castShadow = true;
  group.add(trunk);

  const crownPositions = [
    { x: 0, y: 3.1, z: 0, r: 1.55 },
    { x: 0.65, y: 2.6, z: 0.45, r: 1.1 },
    { x: -0.65, y: 2.7, z: -0.4, r: 1.15 },
    { x: 0, y: 4.1, z: 0, r: 1.0 },
  ];
  for (const c of crownPositions) {
    const crown = new THREE.Mesh(new THREE.IcosahedronGeometry(c.r, 1), leafMat);
    crown.position.set(c.x, c.y, c.z);
    crown.castShadow = true;
    group.add(crown);
  }

  group.scale.setScalar(scale);
  return group;
}

export function buildStreetLampGroup(): { group: THREE.Group; light: THREE.PointLight } {
  const group = new THREE.Group();
  const poleMat = new THREE.MeshStandardMaterial({ color: '#18181b', metalness: 0.82, roughness: 0.3 });
  const bulbMat = new THREE.MeshStandardMaterial({
    color: '#fef08a',
    emissive: '#f59e0b',
    emissiveIntensity: 2.8,
    roughness: 0.15,
  });

  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.26, 0.45, 10), poleMat);
  base.position.y = 0.22;
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 4.4, 8), poleMat);
  pole.position.y = 2.4;
  pole.castShadow = true;
  const head = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.22, 0.36, 8), poleMat);
  head.position.y = 4.7;
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 10), bulbMat);
  bulb.position.y = 4.55;

  const light = new THREE.PointLight('#fbbf24', 12, 16, 1.7);
  light.position.set(0, 4.4, 0);

  group.add(base, pole, head, bulb, light);
  return { group, light };
}

export function buildTerminalGroup(): {
  group: THREE.Group;
  beaconMat: THREE.MeshStandardMaterial;
  screenMat: THREE.MeshStandardMaterial;
} {
  const group = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: '#1e293b', metalness: 0.72, roughness: 0.32 });
  const trimMat = new THREE.MeshStandardMaterial({ color: '#eab308', metalness: 0.85, roughness: 0.25 });
  const screenMat = new THREE.MeshStandardMaterial({
    color: '#ef4444',
    emissive: '#ef4444',
    emissiveIntensity: 1.8,
    roughness: 0.2,
  });
  const beaconMat = new THREE.MeshStandardMaterial({
    color: '#ef4444',
    emissive: '#ef4444',
    emissiveIntensity: 2.6,
    roughness: 0.15,
  });

  const plinth = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.22, 1.1), bodyMat);
  plinth.position.y = 0.11;
  const kiosk = new THREE.Mesh(new THREE.BoxGeometry(0.76, 1.38, 0.56), bodyMat);
  kiosk.position.y = 0.82;
  kiosk.castShadow = true;
  const accentBar = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.08, 0.6), trimMat);
  accentBar.position.y = 1.48;
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.58, 0.42), screenMat);
  screen.position.set(0, 1.16, 0.285);
  const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.45, 6), bodyMat);
  spire.position.y = 1.72;
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.12, 10, 10), beaconMat);
  beacon.position.y = 1.98;

  group.add(plinth, kiosk, accentBar, screen, spire, beacon);
  return { group, beaconMat, screenMat };
}

export function buildExtractionGroup(): {
  group: THREE.Group;
  ringMat: THREE.MeshStandardMaterial;
} {
  const group = new THREE.Group();
  const padMat = new THREE.MeshStandardMaterial({ color: '#111827', roughness: 0.7, metalness: 0.3 });
  const ringMat = new THREE.MeshStandardMaterial({
    color: '#64748b',
    emissive: '#64748b',
    emissiveIntensity: 0.6,
    roughness: 0.3,
  });

  const pad = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.7, 0.06, 24), padMat);
  pad.position.y = 0.03;
  pad.receiveShadow = true;
  const ring = new THREE.Mesh(new THREE.RingGeometry(2.15, 2.45, 32), ringMat);
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.07;

  // 4 corner tactical beacons
  const bollardMat = new THREE.MeshStandardMaterial({ color: '#eab308', metalness: 0.7, roughness: 0.3 });
  [0, Math.PI / 2, Math.PI, (Math.PI * 3) / 2].forEach((ang) => {
    const b = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 0.55, 8), bollardMat);
    b.position.set(Math.cos(ang) * 2.55, 0.275, Math.sin(ang) * 2.55);
    group.add(b);
  });

  group.add(pad, ring);
  return { group, ringMat };
}
