# Publishing Media Engine

1. On the default branch, keep the README, MIT license, `manifest.json` and `versions.json` current. The version in `manifest.json` must match `package.json` and the release tag exactly.
2. Push a new numeric tag, such as `1.2.0`, to the verified commit. The release workflow installs locked dependencies, runs the build and tests, attests `main.js`, `manifest.json` and `styles.css`, and publishes those same three files as separate release assets. Never replace the assets of an existing version. Use a new version for a correction.
3. Before submitting, check the release's three files and, if using GitHub CLI, run `gh attestation verify main.js --repo whoisyonaa/media-engine` (repeat for the manifest and CSS).
4. Sign in to the [Obsidian Community directory](https://community.obsidian.md/), link the GitHub account that owns the project, choose **Add a plugin**, and enter `https://github.com/whoisyonaa/media-engine`. Review the manifest, releases, source code and build verification results. Publish the listing only once there are no blocking errors.

See the [submission guide](https://docs.obsidian.md/Plugins/Releasing/Submit%20your%20plugin), [plugin requirements](https://docs.obsidian.md/community-directory/submission-requirements-for-plugins) and [developer policies](https://docs.obsidian.md/community-directory/developer-policies). The GitHub release is separate from the community listing.
