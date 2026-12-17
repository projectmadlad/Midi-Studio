import * as vscode from 'vscode';
import { MidiEditorProvider } from './midiEditorProvider';
import { createEmptySong } from './shared/midiParser';
import { writeMidi } from './shared/midiWriter';

export function activate(context: vscode.ExtensionContext): void {
  context.subscriptions.push(MidiEditorProvider.register(context));

  context.subscriptions.push(
    vscode.commands.registerCommand('midiStudio.openInStudio', async (uri?: vscode.Uri) => {
      const target = uri ?? vscode.window.activeTextEditor?.document.uri;
      if (!target) {
        const picked = await vscode.window.showOpenDialog({
          canSelectMany: false,
          filters: { 'MIDI Files': ['mid', 'midi'] },
        });
        if (!picked || picked.length === 0) return;
        await vscode.commands.executeCommand(
          'vscode.openWith',
          picked[0],
          MidiEditorProvider.viewType
        );
        return;
      }
      await vscode.commands.executeCommand('vscode.openWith', target, MidiEditorProvider.viewType);
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('midiStudio.createNew', async () => {
      const defaultDir = vscode.workspace.workspaceFolders?.[0]?.uri;
      const defaultUri = defaultDir
        ? vscode.Uri.joinPath(defaultDir, 'untitled.mid')
        : undefined;

      const saveUri = await vscode.window.showSaveDialog({
        defaultUri,
        filters: { 'MIDI Files': ['mid', 'midi'] },
        saveLabel: 'Create MIDI File',
      });

      if (!saveUri) return;

      const song = createEmptySong(120, 480);
      const bytes = writeMidi(song);
      await vscode.workspace.fs.writeFile(saveUri, bytes);
      await vscode.commands.executeCommand('vscode.openWith', saveUri, MidiEditorProvider.viewType);
    })
  );
}

export function deactivate(): void {
  // Nothing to clean up explicitly
}
