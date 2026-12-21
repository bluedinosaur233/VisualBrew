import fs from 'node:fs';
import path from 'node:path';

// Both Windows launchers use the same bundled runtime, even after a move.
export function portableCliPath(): string | undefined {
  if (process.platform !== 'win32' || !process.versions.electron) return;
  const cli = path.resolve(path.dirname(process.execPath), '../vbrew.exe');
  return fs.existsSync(cli) ? cli : undefined;
}

export function portableCommand(): string | undefined {
  const cli = portableCliPath();
  return cli && "& '" + cli.replaceAll("'", "''") + "'";
}

export function agentInstructions(text: string): string {
  const command = portableCommand();
  if (!command) return text;
  const note = "In PowerShell, replace the leading `vbrew` in every command with `" +
    command + "`. For example, run `" + command + " inbox --json`.";
  // Keep YAML front matter at the start and place the invocation before the examples.
  return text.replace(/^#{1,2} .+$/m, heading => heading + '\n\n' + note + '\n');
}

// Include the resolved path in the installed content and its hash so moving the ZIP triggers an update.
export function readAgentSkill(source: string): string {
  return agentInstructions(fs.readFileSync(source, 'utf8'));
}
