"use client";

import React, { useRef } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { Float, MeshDistortMaterial, Sparkles, Torus } from "@react-three/drei";
import * as THREE from "three";
import { motion, useScroll, useTransform } from "framer-motion";
import { usePerformanceTier } from "@/lib/use-performance-tier";

function AbstractHeroCore({ pointer }: { pointer: React.MutableRefObject<{ x: number; y: number }> }) {
  const groupRef = useRef<THREE.Group>(null);
  const ring1Ref = useRef<THREE.Mesh>(null);
  const ring2Ref = useRef<THREE.Mesh>(null);

  useFrame((state, delta) => {
    const t = state.clock.elapsedTime;
    if (groupRef.current) {
      groupRef.current.rotation.y += delta * 0.16;
      groupRef.current.rotation.x = THREE.MathUtils.lerp(
        groupRef.current.rotation.x,
        pointer.current.y * 0.18 + Math.sin(t * 0.4) * 0.08,
        0.04
      );
      groupRef.current.position.x = THREE.MathUtils.lerp(
        groupRef.current.position.x,
        1.95 + pointer.current.x * 0.25,
        0.04
      );
    }
    if (ring1Ref.current) ring1Ref.current.rotation.z += delta * 0.28;
    if (ring2Ref.current) ring2Ref.current.rotation.x -= delta * 0.22;
  });

  return (
    <group ref={groupRef} position={[1.95, 0.2, -0.5]}>
      <Float speed={1.5} rotationIntensity={0.25} floatIntensity={0.45}>
        <mesh>
          <octahedronGeometry args={[0.88, 2]} />
          <MeshDistortMaterial
            color="#10121c"
            emissive="#7c3aed"
            emissiveIntensity={0.38}
            roughness={0.22}
            metalness={0.85}
            distort={0.22}
            speed={1.6}
          />
        </mesh>
        <mesh scale={1.18}>
          <icosahedronGeometry args={[0.88, 1]} />
          <meshBasicMaterial color="#06b6d4" wireframe transparent opacity={0.22} />
        </mesh>
      </Float>

      <Torus ref={ring1Ref} args={[1.42, 0.018, 12, 80]} rotation={[Math.PI / 3, 0.35, 0]}>
        <meshStandardMaterial color="#8B5CF6" emissive="#8B5CF6" emissiveIntensity={1.1} />
      </Torus>
      <Torus ref={ring2Ref} args={[1.68, 0.014, 12, 80]} rotation={[-Math.PI / 4, -0.35, 0]}>
        <meshStandardMaterial color="#38BDF8" emissive="#38BDF8" emissiveIntensity={1.0} />
      </Torus>
    </group>
  );
}

export function HeroAmbient3D() {
  const { allowHeavyGraphics, reducedMotion } = usePerformanceTier();
  const pointer = useRef({ x: 0, y: 0 });
  const { scrollY } = useScroll();
  const parallaxY = useTransform(scrollY, [0, 400], [0, -45]);

  return (
    <div
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden"
      onMouseMove={(e) => {
        pointer.current.x = (e.clientX / window.innerWidth - 0.5) * 2;
        pointer.current.y = (e.clientY / window.innerHeight - 0.5) * 2;
      }}
    >
      {/* Soft gradient lighting behind the hero & prompt composer */}
      <motion.div
        style={reducedMotion ? undefined : { y: parallaxY }}
        className="absolute inset-x-0 top-12 mx-auto h-[380px] max-w-4xl rounded-full bg-[radial-gradient(ellipse_at_center,_rgba(139,92,246,0.22),_rgba(59,130,246,0.14)_40%,_rgba(6,182,212,0.06)_68%,_transparent_80%)] blur-3xl"
      />

      {/* Lightweight Interactive 3D Floating Object & Ambient Particles (auto-disabled on low-perf / reduced-motion) */}
      {allowHeavyGraphics && (
        <motion.div
          style={{ y: parallaxY }}
          className="absolute inset-0 opacity-75"
        >
          <Canvas
            dpr={[1, 1.4]}
            camera={{ position: [0, 0, 5.2], fov: 42 }}
            gl={{ alpha: true, antialias: true, powerPreference: "low-power" }}
          >
            <ambientLight intensity={0.4} />
            <directionalLight position={[4, 4, 4]} intensity={1.4} color="#8B5CF6" />
            <directionalLight position={[-4, -2, 3]} intensity={1.1} color="#38BDF8" />
            <AbstractHeroCore pointer={pointer} />
            <Sparkles count={30} scale={[10, 6, 4]} size={1.5} speed={0.25} color="#38BDF8" opacity={0.5} />
            <Sparkles count={20} scale={[9, 5, 3]} size={1.4} speed={0.2} color="#8B5CF6" opacity={0.42} />
          </Canvas>
        </motion.div>
      )}
    </div>
  );
}
