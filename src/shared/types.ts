export interface MidiNote {
  id: string;
  /** MIDI pitch 0..127 (60 = C4) */
  midi: number;
  /** Note start in MIDI ticks */
  startTick: number;
  /** Note duration in MIDI ticks (>= 1) */
  durationTicks: number;
  /** Velocity 1..127 */
  velocity: number;
  /** MIDI channel 0..15 (9 = GM drums) */
  channel: number;
}

export interface MidiControlChange {
  tick: number;
  controller: number;
  value: number;
  channel: number;
}

export interface MidiPitchBend {
  tick: number;
  /** Signed 14-bit pitch bend: -8192..8191 (0 = center) */
  value: number;
  channel: number;
}

export interface TempoEvent {
  tick: number;
  /** Microseconds per quarter note */
  microsecondsPerBeat: number;
  bpm: number;
}

export interface TimeSignatureEvent {
  tick: number;
  numerator: number;
  denominator: number;
}

export interface MidiTrack {
  id: string;
  name: string;
  /** Primary channel 0..15 */
  channel: number;
  /** General MIDI program 0..127 */
  program: number;
  color: string;
  muted: boolean;
  solo: boolean;
  /** Track mix volume 0..1 */
  volume: number;
  isDrum: boolean;
  notes: MidiNote[];
  controlChanges: MidiControlChange[];
  pitchBends: MidiPitchBend[];
}

export interface MidiSong {
  format: number;
  ppq: number;
  tempos: TempoEvent[];
  timeSignatures: TimeSignatureEvent[];
  tracks: MidiTrack[];
  totalTicks: number;
  keySignature?: {
    sharpsFlats: number;
    isMinor: boolean;
  };
}

export const TRACK_PALETTE = [
  '#4ea8de', // Cerulean
  '#f26b5b', // Coral
  '#52c48c', // Sage
  '#9b7bf7', // Violet
  '#eab308', // Amber
  '#ec6b9f', // Rose
  '#2dd4bf', // Teal
  '#fb923c', // Tangerine
  '#60a5fa', // Sky
  '#a3e635', // Lime
] as const;

export type HostToWebviewMessage =
  | {
      type: 'load';
      song: MidiSong;
      fileName: string;
      isDirty: boolean;
    }
  | {
      type: 'update';
      song: MidiSong;
      isDirty: boolean;
    }
  | {
      type: 'dirtyState';
      isDirty: boolean;
    }
  | {
      type: 'saved';
      fileName: string;
    }
  | {
      type: 'error';
      message: string;
    };

export type WebviewToHostMessage =
  | {
      type: 'ready';
    }
  | {
      type: 'commitEdit';
      label: string;
      song: MidiSong;
    }
  | {
      type: 'requestUndo';
    }
  | {
      type: 'requestRedo';
    }
  | {
      type: 'requestSave';
    }
  | {
      type: 'exportWav';
      suggestedName: string;
      base64Wav: string;
    };
