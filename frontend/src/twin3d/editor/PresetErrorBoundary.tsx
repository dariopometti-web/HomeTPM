/**
 * ErrorBoundary for GLB/preset loading failures. Displays a small 3D fallback
 * (red box at floor level) instead of crashing the Canvas tree when a Meshy
 * asset fails to load (network error, corrupt GLB, missing texture, etc.).
 */
/* eslint-disable react/no-unknown-property */
import React from 'react';

interface State { hasError: boolean; message?: string }
interface Props { children: React.ReactNode; roomId?: string }

export class PresetErrorBoundary extends React.Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message ?? 'Unknown error' };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    // Silent log — do not crash the whole scene.
    // eslint-disable-next-line no-console
    console.warn('[PresetErrorBoundary]', this.props.roomId ?? '(unknown)', error.message, info.componentStack?.slice(0, 200));
  }

  render() {
    if (this.state.hasError) {
      return (
        <mesh position={[0, 0.5, 0]}>
          <boxGeometry args={[0.6, 0.6, 0.6]} />
          <meshStandardMaterial color="#B84A3E" roughness={0.7} />
        </mesh>
      );
    }
    return <>{this.props.children}</>;
  }
}
