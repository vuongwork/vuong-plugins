# Privacy

vuong-docsync runs on the user's machine (or the team's CI server). It calls no AI model and no service other than those below.

- **Team members** (read the mirror): only `git`, with the mirror remote the team set up. No Microsoft account is needed or used.
- **Sync operator**: reads (read only) the document folder on SharePoint / OneDrive through Microsoft Graph (`graph.microsoft.com`, sign-in at `login.microsoftonline.com`), permissions `Files.Read.All` and `User.Read`, with the app the operator's company registered. The sign-in is kept in `~/.docsync/token_cache.json` (or `$DOCSYNC_HOME`) on that machine, mode 600, and sent nowhere.
- **First run**: downloads msal, requests, openpyxl, lxml, pypdfium2 from pypi.org and files.pythonhosted.org into a private venv `~/.vuong-docsync/venv`.
- The mirror holds copies of the documents and the name of the author of each version (from the SharePoint version history). It is pushed to its remote only by `sync --push`; whoever can read that remote can read the documents, so give the mirror repo the same access as the original SharePoint folder.
- The plugin holds no project, tenant or account data. A project's settings (`docsync.json`) are written inside that project by `init`.
