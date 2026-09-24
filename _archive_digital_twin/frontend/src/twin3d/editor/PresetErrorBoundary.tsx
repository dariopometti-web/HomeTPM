/**
 * PresetErrorBoundary — Twin V2 (POST-AUDIT rewrite).
 *
 * Cambiamenti rispetto alla versione precedente:
 *   • Nessun "cubo rosso" nel percorso utente. Il fallback default è null
 *     (invisibile). Il rendering della UI non contiene più il B84A3E.
 *   • Log esplicito e strutturato: presetId + errore + stack breve → console.error.
 *   • Optional `onError` callback per aggregatori (matrix bench D, telemetria).
 *   • Optional `debug` flag: durante il bench D il boundary può disegnare un
 *     placeholder visibile (etichetta + cubo) per identificare visivamente il preset
 *     che fallisce.
 */
/* eslint-disable react/no-unknown-property */
import React from 'react';

interface State { hasError: boolean; message?: string; stack?: string }
interface Props {
  children: React.ReactNode;
  roomId?: string;
  presetId?: string;
  /**
   * Se true → disegna placeholder visibile in scena (cubo + testo). Usato SOLO
   * nel matrix bench (D). Default false: fallback totalmente invisibile.
   */
  debug?: boolean;
  /** Callback per collezionare errori (es. matrix bench aggregator). */
  onError?: (info: { roomId?: string; presetId?: string; message: string; stack?: string }) => void;
}

export class PresetErrorBoundary extends React.Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message ?? 'Unknown error', stack: error?.stack };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    const { roomId, presetId, onError } = this.props;
    // Log strutturato — nessun catch silenzioso.
    // eslint-disable-next-line no-console
    console.error(
      `[TwinV2] Preset load failed | roomId=${roomId ?? '?'} presetId=${presetId ?? '?'} | ${error.message}`,
      { stack: error.stack, componentStack: info.componentStack?.slice(0, 300) },
    );
    try {
      onError?.({ roomId, presetId, message: error.message, stack: error.stack });
    } catch {
      // se il consumer throwa, non propaghiamo (evita loop)
    }
  }

  render() {
    if (this.state.hasError) {
      // Debug mode → placeholder visibile (matrix bench only).
      if (this.props.debug) {
        return (
          <mesh position={[0, 0.5, 0]}>
            <boxGeometry args={[0.6, 0.6, 0.6]} />
            <meshStandardMaterial color="#B84A3E" roughness={0.7} />
          </mesh>
        );
      }
      // Default → invisibile.
      return null;
    }
    return <>{this.props.children}</>;
  }
}
