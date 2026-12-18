"use client";

import React, { Suspense, useEffect, useRef } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { ContactShadows, Grid, OrbitControls, useGLTF } from "@react-three/drei";
import * as THREE from "three";
import { CAMERA_PRESETS } from "@/lib/studio-data";

export type BodyAnimationId = "idle" | "walk" | "wave" | "talk" | "hero_pose";
export type FacialExpressionId = "neutral" | "smile" | "surprised" | "determined" | "speak";
export type EnvironmentPresetId = "obsidian" | "cyber_grid" | "foundry" | "studio_clean";

export interface Scene3DConfig {
  id: string;
  name: string;
  durationSec: number;
  characterPreset: "stylized-hero" | "cyber-bot" | "companion-orb";
  characterColor: string;
  glbUrl: string | null;
  animation: BodyAnimationId;
  expression: FacialExpressionId;
  environment: EnvironmentPresetId;
  cameraId: string;
  keyLightIntensity: number;
  rimColor: string;
  posX: number;
  posY: number;
  rotY: number;
  scale: number;
}

function UploadedGLBModel({
  url,
  scene,
  isPlaying,
}: {
  url: string;
  scene: Scene3DConfig;
  isPlaying: boolean;
}) {
  const gltf = useGLTF(url);
  const ref = useRef<THREE.Group>(null);

  useFrame((state, delta) => {
    if (!ref.current) return;
    if (isPlaying && scene.animation === "walk") {
      ref.current.position.y = scene.posY + Math.abs(Math.sin(state.clock.elapsedTime * 5)) * 0.08;
    } else if (isPlaying) {
      ref.current.position.y = scene.posY + Math.sin(state.clock.elapsedTime * 2) * 0.03;
    } else {
      ref.current.position.y = scene.posY;
    }
    if (isPlaying && scene.animation === "hero_pose") {
      ref.current.rotation.y += delta * 0.4;
    }
  });

  return (
    <group
      ref={ref}
      position={[scene.posX, scene.posY, 0]}
      rotation={[0, scene.rotY, 0]}
      scale={scene.scale}
    >
      <primitive object={gltf.scene} />
    </group>
  );
}

function ArticulatedProceduralCharacter({
  scene,
  isPlaying,
  timelineTimeSec,
}: {
  scene: Scene3DConfig;
  isPlaying: boolean;
  timelineTimeSec: number;
}) {
  const rootRef = useRef<THREE.Group>(null);
  const headRef = useRef<THREE.Group>(null);
  const leftArmRef = useRef<THREE.Group>(null);
  const rightArmRef = useRef<THREE.Group>(null);
  const leftLegRef = useRef<THREE.Group>(null);
  const rightLegRef = useRef<THREE.Group>(null);
  const mouthRef = useRef<THREE.Mesh>(null);

  useFrame((state) => {
    const t = isPlaying ? state.clock.elapsedTime : timelineTimeSec;
    const anim = scene.animation;

    if (rootRef.current) {
      const bob =
        anim === "walk"
          ? Math.abs(Math.sin(t * 6)) * 0.08
          : Math.sin(t * 2.2) * 0.03;
      rootRef.current.position.set(scene.posX, scene.posY + bob, 0);
      rootRef.current.rotation.y = scene.rotY + (anim === "hero_pose" ? Math.sin(t * 0.8) * 0.25 : 0);
    }

    if (leftArmRef.current && rightArmRef.current) {
      if (anim === "wave") {
        rightArmRef.current.rotation.z = -2.4 + Math.sin(t * 7) * 0.35;
        leftArmRef.current.rotation.z = 0.2;
      } else if (anim === "walk") {
        leftArmRef.current.rotation.x = Math.sin(t * 6) * 0.65;
        rightArmRef.current.rotation.x = -Math.sin(t * 6) * 0.65;
        rightArmRef.current.rotation.z = -0.15;
        leftArmRef.current.rotation.z = 0.15;
      } else if (anim === "hero_pose") {
        leftArmRef.current.rotation.z = 0.65;
        rightArmRef.current.rotation.z = -0.65;
        leftArmRef.current.rotation.x = -0.35;
        rightArmRef.current.rotation.x = -0.35;
      } else if (anim === "talk") {
        leftArmRef.current.rotation.x = -0.4 + Math.sin(t * 4) * 0.2;
        rightArmRef.current.rotation.x = -0.5 + Math.cos(t * 4.5) * 0.25;
        leftArmRef.current.rotation.z = 0.25;
        rightArmRef.current.rotation.z = -0.25;
      } else {
        leftArmRef.current.rotation.set(0, 0, 0.16 + Math.sin(t * 2) * 0.03);
        rightArmRef.current.rotation.set(0, 0, -0.16 - Math.sin(t * 2) * 0.03);
      }
    }

    if (leftLegRef.current && rightLegRef.current) {
      if (anim === "walk") {
        leftLegRef.current.rotation.x = -Math.sin(t * 6) * 0.6;
        rightLegRef.current.rotation.x = Math.sin(t * 6) * 0.6;
      } else {
        leftLegRef.current.rotation.x = 0;
        rightLegRef.current.rotation.x = 0;
      }
    }

    if (headRef.current) {
      headRef.current.rotation.y = anim === "talk" ? Math.sin(t * 2.5) * 0.16 : Math.sin(t * 1.1) * 0.06;
      headRef.current.rotation.x = scene.expression === "determined" ? 0.06 : 0;
    }

    if (mouthRef.current) {
      if (scene.expression === "speak" || anim === "talk") {
        mouthRef.current.scale.y = 0.6 + Math.abs(Math.sin(t * 11)) * 1.5;
      } else if (scene.expression === "surprised") {
        mouthRef.current.scale.set(1.1, 2.0, 1);
      } else if (scene.expression === "smile") {
        mouthRef.current.scale.set(1.35, 0.75, 1);
      } else {
        mouthRef.current.scale.set(1.0, 0.45, 1);
      }
    }
  });

  const isBot = scene.characterPreset === "cyber-bot";
  const isOrb = scene.characterPreset === "companion-orb";

  if (isOrb) {
    return (
      <group ref={rootRef} scale={scene.scale}>
        <mesh position={[0, 1.25, 0]} castShadow>
          <sphereGeometry args={[0.45, 32, 32]} />
          <meshStandardMaterial color={scene.characterColor} metalness={0.6} roughness={0.22} />
        </mesh>
        <mesh position={[-0.14, 1.32, 0.4]}>
          <sphereGeometry args={[0.06, 16, 16]} />
          <meshStandardMaterial color="#ffffff" emissive="#60a5fa" emissiveIntensity={1.6} />
        </mesh>
        <mesh position={[0.14, 1.32, 0.4]}>
          <sphereGeometry args={[0.06, 16, 16]} />
          <meshStandardMaterial color="#ffffff" emissive="#60a5fa" emissiveIntensity={1.6} />
        </mesh>
        <mesh ref={mouthRef} position={[0, 1.15, 0.42]}>
          <boxGeometry args={[0.16, 0.05, 0.04]} />
          <meshStandardMaterial color="#ffffff" emissive="#a78bfa" emissiveIntensity={1.2} />
        </mesh>
      </group>
    );
  }

  return (
    <group ref={rootRef} scale={scene.scale}>
      {/* Torso */}
      <mesh position={[0, 1.05, 0]} castShadow>
        {isBot ? <boxGeometry args={[0.56, 0.68, 0.34]} /> : <capsuleGeometry args={[0.25, 0.42, 8, 16]} />}
        <meshStandardMaterial
          color={scene.characterColor}
          metalness={isBot ? 0.75 : 0.25}
          roughness={isBot ? 0.25 : 0.5}
        />
      </mesh>

      {/* Head & Facial Expression Rig */}
      <group ref={headRef} position={[0, 1.66, 0]}>
        <mesh castShadow>
          {isBot ? <boxGeometry args={[0.42, 0.38, 0.38]} /> : <sphereGeometry args={[0.24, 24, 24]} />}
          <meshStandardMaterial color={isBot ? "#1e2230" : "#e2c7b3"} roughness={0.45} />
        </mesh>
        {/* Eyes */}
        <mesh position={[-0.08, 0.04, 0.2]}>
          <sphereGeometry args={[0.036, 12, 12]} />
          <meshStandardMaterial
            color={scene.expression === "determined" ? "#a78bfa" : "#60a5fa"}
            emissive={scene.expression === "determined" ? "#8b5cf6" : "#3b82f6"}
            emissiveIntensity={1.3}
          />
        </mesh>
        <mesh position={[0.08, 0.04, 0.2]}>
          <sphereGeometry args={[0.036, 12, 12]} />
          <meshStandardMaterial
            color={scene.expression === "determined" ? "#a78bfa" : "#60a5fa"}
            emissive={scene.expression === "determined" ? "#8b5cf6" : "#3b82f6"}
            emissiveIntensity={1.3}
          />
        </mesh>
        {/* Mouth */}
        <mesh ref={mouthRef} position={[0, -0.08, 0.21]}>
          <boxGeometry args={[0.11, 0.035, 0.03]} />
          <meshStandardMaterial color="#f8fafc" emissive="#8b5cf6" emissiveIntensity={0.6} />
        </mesh>
      </group>

      {/* Arms */}
      <group ref={leftArmRef} position={[-0.36, 1.32, 0]}>
        <mesh position={[0, -0.22, 0]} castShadow>
          <capsuleGeometry args={[0.075, 0.36, 6, 12]} />
          <meshStandardMaterial color={scene.characterColor} roughness={0.45} />
        </mesh>
      </group>
      <group ref={rightArmRef} position={[0.36, 1.32, 0]}>
        <mesh position={[0, -0.22, 0]} castShadow>
          <capsuleGeometry args={[0.075, 0.36, 6, 12]} />
          <meshStandardMaterial color={scene.characterColor} roughness={0.45} />
        </mesh>
      </group>

      {/* Legs */}
      <group ref={leftLegRef} position={[-0.14, 0.62, 0]}>
        <mesh position={[0, -0.28, 0]} castShadow>
          <capsuleGeometry args={[0.09, 0.42, 6, 12]} />
          <meshStandardMaterial color="#1e2230" roughness={0.6} />
        </mesh>
      </group>
      <group ref={rightLegRef} position={[0.14, 0.62, 0]}>
        <mesh position={[0, -0.28, 0]} castShadow>
          <capsuleGeometry args={[0.09, 0.42, 6, 12]} />
          <meshStandardMaterial color="#1e2230" roughness={0.6} />
        </mesh>
      </group>
    </group>
  );
}

function CameraController({ cameraId }: { cameraId: string }) {
  const { camera } = useThree();
  const preset = CAMERA_PRESETS.find((c) => c.id === cameraId) ?? CAMERA_PRESETS[0];

  useEffect(() => {
    camera.position.set(...preset.threeDDelta.pos);
    if (camera instanceof THREE.PerspectiveCamera) {
      camera.fov = preset.threeDDelta.fov;
      camera.updateProjectionMatrix();
    }
    camera.lookAt(...preset.threeDDelta.target);
  }, [camera, preset]);

  return null;
}

export function Studio3DViewport({
  scene,
  isPlaying,
  timelineTimeSec,
  canvasRef,
}: {
  scene: Scene3DConfig;
  isPlaying: boolean;
  timelineTimeSec: number;
  canvasRef: React.MutableRefObject<HTMLCanvasElement | null>;
}) {
  const bg =
    scene.environment === "cyber_grid"
      ? "#080912"
      : scene.environment === "foundry"
      ? "#0b0d14"
      : scene.environment === "studio_clean"
      ? "#141620"
      : "#07080d";

  return (
    <div className="relative h-[420px] sm:h-[480px] w-full rounded-2xl overflow-hidden border border-[var(--border-subtle)] bg-[#07080d]">
      <Canvas
        shadows
        dpr={[1, 1.75]}
        gl={{ preserveDrawingBuffer: true }}
        onCreated={({ gl }) => {
          canvasRef.current = gl.domElement;
        }}
        camera={{ position: [0, 1.4, 4.5], fov: 42 }}
      >
        <color attach="background" args={[bg]} />
        <ambientLight intensity={0.5} />
        <directionalLight
          position={[4, 6, 4]}
          intensity={scene.keyLightIntensity}
          castShadow
          color="#ffffff"
        />
        <directionalLight position={[-4, 3, -3]} intensity={1.4} color={scene.rimColor} />
        <pointLight position={[0, 3, 2.5]} intensity={0.8} color="#3b82f6" />

        {scene.glbUrl ? (
          <Suspense fallback={null}>
            <UploadedGLBModel url={scene.glbUrl} scene={scene} isPlaying={isPlaying} />
          </Suspense>
        ) : (
          <ArticulatedProceduralCharacter
            scene={scene}
            isPlaying={isPlaying}
            timelineTimeSec={timelineTimeSec}
          />
        )}

        {(scene.environment === "cyber_grid" || scene.environment === "foundry") && (
          <Grid
            args={[14, 14]}
            cellColor={scene.environment === "cyber_grid" ? "#3b82f6" : "#272b3a"}
            sectionColor="#8b5cf6"
            fadeDistance={16}
          />
        )}

        <ContactShadows position={[0, 0, 0]} opacity={0.45} scale={10} blur={2} far={4} />
        <CameraController cameraId={scene.cameraId} />
        <OrbitControls makeDefault target={[0, 1.0, 0]} />
      </Canvas>
    </div>
  );
}
