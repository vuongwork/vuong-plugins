# Privacy Policy — vuong-arch

_Last updated: 2026-12-03_

vuong-arch is a Claude Code plugin made by vuongwork. This page explains what the plugin does with data.

## Summary

The plugin **does not collect, send, or store any data on servers run by the author**. Everything it creates stays on your own machine.

## What the plugin reads and writes

Everything below happens locally, in folders you choose:

- **Requirements.** The scripts read `requirements.json` written by vuong-spec and your `arch.config.json`. They do not open the intake package or any other project file.
- **Work folder.** They write the brief, the draft, the gate results and the cost log to the work folder (by default `arch-work/`).
- **Output.** They write `tech-solution.md`, `adr/ADR-*.md`, `coding-convention.md`, `code.config.json`, `questions.json`, the ID ledger `arch.ids.json` and the state file `arch.state.json` to the output folder (by default `arch/`).

## Model use

The scripts call no model and make no network request. The writer agent runs inside Claude Code and reads the brief and the plugin's own instructions. Your use of Claude Code, including what Claude reads from your project, is covered by [Anthropic's privacy policy](https://www.anthropic.com/legal/privacy), not by this page.

## Removing data

Delete the work folder and the output folder. Uninstalling the plugin removes the plugin's own files.

## Contact

Questions or issues: [GitHub Issues](https://github.com/vuongwork/vuong-plugins/issues) or vuongpq.work@gmail.com.
