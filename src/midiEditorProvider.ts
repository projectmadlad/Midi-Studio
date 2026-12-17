import * as path from 'path';
import * as vscode from 'vscode';
import { MidiDocument } from './midiDocument';
import { HostToWebviewMessage, WebviewToHostMessage } from './shared/types';

function getNonce(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let result = '';
  for (let i = 0; i < 32; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
}

export class MidiEditorProvider implements vscode.CustomEditorProvider<MidiDocument> {
  public static readonly viewType = 'midiStudio.editor';

  private readonly _onDidChangeCustomDocument = new vscode.EventEmitter<
    vscode.CustomDocumentEditEvent<MidiDocument>
  >();
  public readonly onDidChangeCustomDocument = this._onDidChangeCustomDocument.event;

  private readonly _panels = new Map<string, Set<vscode.WebviewPanel>>();

  constructor(private readonly _context: vscode.ExtensionContext) {}

  public static register(context: vscode.ExtensionContext): vscode.Disposable {
    const provider = new MidiEditorProvider(context);
    return vscode.window.registerCustomEditorProvider(
      MidiEditorProvider.viewType,
      provider,
      {
        webviewOptions: {
          retainContextWhenHidden: true,
        },
        supportsMultipleEditorsPerDocument: false,
      }
    );
  }

  public async openCustomDocument(
    uri: vscode.Uri,
    openContext: vscode.CustomDocumentOpenContext,
    _token: vscode.CancellationToken
  ): Promise<MidiDocument> {
    const doc = await MidiDocument.create(uri, openContext.backupId, {
      readFile: async (target) => new Uint8Array(await vscode.workspace.fs.readFile(target)),
      writeFile: async (target, data) => {
        await vscode.workspace.fs.writeFile(target, data);
      },
    });

    const editSub = doc.onDidEdit((e) => {
      this._onDidChangeCustomDocument.fire({
        document: doc,
        label: e.label,
        undo: e.undo,
        redo: e.redo,
      });
    });

    const contentSub = doc.onDidChangeContent(({ song, isDirty }) => {
      this._broadcast(doc.uri, {
        type: 'update',
        song,
        isDirty,
      });
    });

    const saveSub = doc.onDidSave((savedUri) => {
      this._broadcast(doc.uri, {
        type: 'saved',
        fileName: path.basename(savedUri.fsPath || savedUri.path),
      });
    });

    doc.onDidDispose(() => {
      editSub.dispose();
      contentSub.dispose();
      saveSub.dispose();
    });

    return doc;
  }

  public async resolveCustomEditor(
    document: MidiDocument,
    webviewPanel: vscode.WebviewPanel,
    _token: vscode.CancellationToken
  ): Promise<void> {
    const key = document.uri.toString();
    let set = this._panels.get(key);
    if (!set) {
      set = new Set();
      this._panels.set(key, set);
    }
    set.add(webviewPanel);

    webviewPanel.onDidDispose(() => {
      set?.delete(webviewPanel);
      if (set && set.size === 0) {
        this._panels.delete(key);
      }
    });

    webviewPanel.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this._context.extensionUri, 'dist')],
    };

    webviewPanel.webview.html = this._getHtmlForWebview(webviewPanel.webview);

    webviewPanel.webview.onDidReceiveMessage((msg: WebviewToHostMessage) => {
      switch (msg.type) {
        case 'ready': {
          this._postMessage(webviewPanel.webview, {
            type: 'load',
            song: document.song,
            fileName: path.basename(document.uri.fsPath || document.uri.path),
            isDirty: document.isDirty,
          });
          break;
        }
        case 'commitEdit': {
          document.makeEdit(msg.label, msg.song);
          // Notify other panels if any, and confirm dirty state
          this._postMessage(webviewPanel.webview, {
            type: 'dirtyState',
            isDirty: document.isDirty,
          });
          break;
        }
        case 'requestUndo': {
          void vscode.commands.executeCommand('undo');
          break;
        }
        case 'requestRedo': {
          void vscode.commands.executeCommand('redo');
          break;
        }
        case 'requestSave': {
          void this._handleRequestSave(document, webviewPanel.webview);
          break;
        }
        case 'exportWav': {
          void this._handleExportWav(document.uri, msg.suggestedName, msg.base64Wav);
          break;
        }
      }
    });
  }

  private async _handleRequestSave(
    document: MidiDocument,
    webview: vscode.Webview
  ): Promise<void> {
    try {
      const wasDirty = document.isDirty;
      await vscode.commands.executeCommand('workbench.action.files.save');
      // If workbench save didn't invoke saveCustomDocument (e.g. webview focus or already-clean file),
      // write directly so clicking Save always persists the current MIDI state reliably.
      if (document.isDirty || !wasDirty) {
        const cts = new vscode.CancellationTokenSource();
        try {
          await document.save(cts.token);
        } finally {
          cts.dispose();
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to save MIDI file';
      this._postMessage(webview, { type: 'error', message });
      void vscode.window.showErrorMessage(`MIDI Studio: ${message}`);
    }
  }

  private async _handleExportWav(
    sourceUri: vscode.Uri,
    suggestedName: string,
    base64Wav: string
  ): Promise<void> {
    const dir = path.dirname(sourceUri.fsPath || sourceUri.path);
    const defaultUri = vscode.Uri.file(path.join(dir, suggestedName));
    const saveUri = await vscode.window.showSaveDialog({
      defaultUri,
      filters: { 'WAV Audio': ['wav'] },
      saveLabel: 'Export WAV',
    });
    if (!saveUri) return;

    const bytes = Buffer.from(base64Wav, 'base64');
    await vscode.workspace.fs.writeFile(saveUri, bytes);
    void vscode.window.showInformationMessage(`Exported WAV audio to ${path.basename(saveUri.fsPath)}`);
  }

  public saveCustomDocument(
    document: MidiDocument,
    cancellation: vscode.CancellationToken
  ): Thenable<void> {
    return document.save(cancellation);
  }

  public saveCustomDocumentAs(
    document: MidiDocument,
    destination: vscode.Uri,
    cancellation: vscode.CancellationToken
  ): Thenable<void> {
    return document.saveAs(destination, cancellation);
  }

  public revertCustomDocument(
    document: MidiDocument,
    cancellation: vscode.CancellationToken
  ): Thenable<void> {
    return document.revert(cancellation);
  }

  public backupCustomDocument(
    document: MidiDocument,
    context: vscode.CustomDocumentBackupContext,
    cancellation: vscode.CancellationToken
  ): Thenable<vscode.CustomDocumentBackup> {
    return document.backup(context.destination, cancellation);
  }

  private _postMessage(webview: vscode.Webview, message: HostToWebviewMessage): void {
    void webview.postMessage(message);
  }

  private _broadcast(uri: vscode.Uri, message: HostToWebviewMessage): void {
    const panels = this._panels.get(uri.toString());
    if (!panels) return;
    for (const panel of panels) {
      this._postMessage(panel.webview, message);
    }
  }

  private _getHtmlForWebview(webview: vscode.Webview): string {
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this._context.extensionUri, 'dist', 'webview.js')
    );
    const styleUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this._context.extensionUri, 'dist', 'webview.css')
    );
    const nonce = getNonce();

    return /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy"
        content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'; img-src ${webview.cspSource} data:;" />
  <link rel="stylesheet" href="${styleUri}" />
  <title>MIDI Studio</title>
</head>
<body>
  <div id="app"></div>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }
}
