# Privacy Policy — vuong-spec

_Last updated: 2026-12-03_

vuong-spec is a Claude Code plugin made by vuongwork. This page explains what the plugin does with data.

## Summary

The plugin **does not collect, send, or store any data on servers run by the author**. Everything it creates stays on your own machine.

## What the plugin reads and writes

Everything below happens locally, in folders you choose:

- **Intake package.** The scripts read the package `vuong-intake` wrote (`units.json`, `images.json`, `image_decisions.json`, `gate.json`, `pii_person.json`).
- **Work folder.** They write the parts, drafts, source check and gate results to the work folder in your project (by default `spec-work/`), and `requirements.json`, `requirements.ids.json` and `requirements.md` to the output path you set.
- **Private pictures.** Pictures the reviewer marked private in the intake package, and the text read from them by OCR, are never written into the part files the writer agents read. The plugin does not detect faces itself.

## Model use

The scripts call no model and make no network request. The writer agents run inside Claude Code and read the part files and the plugin's own instructions. Your use of Claude Code, including what Claude reads from your project, is covered by [Anthropic's privacy policy](https://www.anthropic.com/legal/privacy), not by this page.

## Removing data

Delete the work folder and the output files. Uninstalling the plugin removes the plugin's own files.

## Contact

Questions or issues: [GitHub Issues](https://github.com/vuongwork/vuong-plugins/issues) or vuongpq.work@gmail.com.
