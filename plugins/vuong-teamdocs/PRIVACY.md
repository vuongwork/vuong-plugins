# Privacy

vuong-teamdocs runs on the user's computer. It has no server and no telemetry.

- Network: only the git server of the documents repo the user set up (`git ls-remote`, `clone`, `fetch`), and, during setup, the download of Git if it is missing.
- It creates an SSH key on the computer. The private key never leaves it; the user pastes the public key into their own account.
- The subjects of new commits and the path of the clone are given to the user's own Claude session.
- `/vuong-teamdocs:bao-file-moi` only drafts text. It sends nothing.
