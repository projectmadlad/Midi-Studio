import * as vscode from 'vscode';
import { computeTotalTicks, createEmptySong, parseMidi } from './shared/midiParser';
import { writeMidi } from './shared/midiWriter';
import { MidiSong } from './shared/types';

export interface MidiDocumentEdit {
  readonly label: string;
  readonly before: MidiSong;
  readonly after: MidiSong;
}

function cloneSong(song: MidiSong): MidiSong {
  return structuredClone(song);
}

export class MidiDocument implements vscode.CustomDocument {
  private _song: MidiSong;
  private _savedSong: MidiSong;
  private _isDirty = false;

  private readonly _onDidDispose = new vscode.EventEmitter<void>();
  public readonly onDidDispose = this._onDidDispose.event;

  private readonly _onDidChangeContent = new vscode.EventEmitter<{
    readonly song: MidiSong;
    readonly isDirty: boolean;
  }>();
  public readonly onDidChangeContent = this._onDidChangeContent.event;

  private readonly _onDidSave = new vscode.EventEmitter<vscode.Uri>();
  public readonly onDidSave = this._onDidSave.event;

  private readonly _onDidEdit = new vscode.EventEmitter<{
    readonly label: string;
    readonly undo: () => void;
    readonly redo: () => void;
  }>();
  public readonly onDidEdit = this._onDidEdit.event;

  private constructor(
    public readonly uri: vscode.Uri,
    initialSong: MidiSong,
    private readonly _delegate: {
      readFile(uri: vscode.Uri): Promise<Uint8Array>;
      writeFile(uri: vscode.Uri, data: Uint8Array): Promise<void>;
    }
  ) {
    this._song = cloneSong(initialSong);
    this._savedSong = cloneSong(initialSong);
  }

  static async create(
    uri: vscode.Uri,
    backupId: string | undefined,
    delegate: {
      readFile(uri: vscode.Uri): Promise<Uint8Array>;
      writeFile(uri: vscode.Uri, data: Uint8Array): Promise<void>;
    }
  ): Promise<MidiDocument> {
    const dataUri = typeof backupId === 'string' ? vscode.Uri.parse(backupId) : uri;
    let song: MidiSong;
    try {
      const bytes = await delegate.readFile(dataUri);
      song = bytes.length === 0 ? createEmptySong() : parseMidi(bytes);
    } catch (err) {
      if (uri.scheme === 'untitled') {
        song = createEmptySong();
      } else {
        throw err;
      }
    }
    const doc = new MidiDocument(uri, song, delegate);
    if (typeof backupId === 'string') {
      doc._isDirty = true;
    }
    return doc;
  }

  public get song(): MidiSong {
    return this._song;
  }

  public get isDirty(): boolean {
    return this._isDirty;
  }

  public makeEdit(label: string, nextSong: MidiSong): void {
    const before = cloneSong(this._song);
    const normalized = cloneSong(nextSong);
    normalized.totalTicks = computeTotalTicks(normalized.tracks, normalized.ppq);
    const after = cloneSong(normalized);

    this._song = after;
    this._isDirty = true;

    this._onDidEdit.fire({
      label,
      undo: () => {
        this._song = cloneSong(before);
        this._onDidChangeContent.fire({ song: this._song, isDirty: this._isDirty });
      },
      redo: () => {
        this._song = cloneSong(after);
        this._onDidChangeContent.fire({ song: this._song, isDirty: this._isDirty });
      },
    });
  }

  public async save(cancellation: vscode.CancellationToken): Promise<void> {
    await this.saveAs(this.uri, cancellation);
  }

  public async saveAs(
    targetResource: vscode.Uri,
    cancellation: vscode.CancellationToken
  ): Promise<void> {
    if (cancellation.isCancellationRequested) {
      return;
    }
    const bytes = writeMidi(this._song);
    await this._delegate.writeFile(targetResource, bytes);
    this._savedSong = cloneSong(this._song);
    this._isDirty = false;
    this._onDidChangeContent.fire({ song: this._song, isDirty: false });
    this._onDidSave.fire(targetResource);
  }

  public async revert(_cancellation: vscode.CancellationToken): Promise<void> {
    try {
      const bytes = await this._delegate.readFile(this.uri);
      this._song = bytes.length === 0 ? createEmptySong() : parseMidi(bytes);
      this._savedSong = cloneSong(this._song);
    } catch {
      this._song = cloneSong(this._savedSong);
    }
    this._isDirty = false;
    this._onDidChangeContent.fire({ song: this._song, isDirty: false });
  }

  public async backup(
    destination: vscode.Uri,
    cancellation: vscode.CancellationToken
  ): Promise<vscode.CustomDocumentBackup> {
    if (!cancellation.isCancellationRequested) {
      const bytes = writeMidi(this._song);
      await this._delegate.writeFile(destination, bytes);
    }
    return {
      id: destination.toString(),
      delete: async () => {
        try {
          await vscode.workspace.fs.delete(destination);
        } catch {
          // ignore cleanup failure
        }
      },
    };
  }

  public dispose(): void {
    this._onDidDispose.fire();
    this._onDidDispose.dispose();
    this._onDidChangeContent.dispose();
    this._onDidSave.dispose();
    this._onDidEdit.dispose();
  }
}
