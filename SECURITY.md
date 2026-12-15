# Security Policy

## Reporting a Vulnerability
If you believe you've found a security issue or a sensitive data exposure risk, please report it privately:

- Use GitHub Private Vulnerability Reporting on `Gmark2000/AIgile-Proof` (Security tab -> Report a vulnerability), or contact the maintainer privately via GitHub.
- Do not open a public GitHub issue with vulnerability details, exploit steps, or sensitive data.

Provide as much detail as possible:
- Description of the issue and potential impact
- Steps to reproduce
- Affected files or configurations (if known)
- Any logs or screenshots that can help us reproduce

We will acknowledge receipt within 3 business days and provide an estimated timeline for remediation.

## Handling Sensitive Information
- Never commit secrets (tokens, API keys, passwords) to the repository.
- Use environment variables or your IDE's MCP secret store.
- Redact internal URLs and personal data in examples.

## Supported Versions
Security reports cover the proof gate and audit CLI (`tools/proof/`), holdout archive packing and unpacking, the GitHub Action (`action.yml`), deterministic workflow state handling, installer file ownership, and MCP configuration templates. We aim to fix confirmed issues on `main` and publish patched minor/patch releases.
