# Contributing

English | [中文](CONTRIBUTING.zh.md)

<a id="meridian"></a>

## Contributing to Meridian

The `onlyLT/deepseek-harness` fork accepts Meridian pull requests. Its stable branch is `meridian-v3`.

1. Before editing, check the current branch and working tree. Start each feature that can be accepted on its own on a separate branch from the latest `origin/meridian-v3`. Resume an existing feature on its branch. If a checkout holds other work, leave it in place and use a separate Git worktree.
2. Run the [built Meridian profile](packages/bundle/meridian-app/README.md#use-this-package) locally with a separate `DSH_HOME` and fictional data. Record the local trial address, commit ID, and steps to try. Keep requested changes on the feature branch and retest the affected behavior.
3. Merge after the relevant checks pass and the maintainer accepts the tested revision. The maintainer may merge their own work into `meridian-v3` locally and push when branch settings allow it. External contributors open a PR targeting `meridian-v3` and share the tested commit and trial steps. Close an open PR when the maintainer rejects the feature.
4. When the maintainer requests a field release, tag the accepted revision and follow the [offline upgrade guide](docs/user/guide/meridian-upgrades.md) to build and deliver the signed `.mup`.

## Contributing to upstream DeepSeek Harness

Thank you for your interest in contributing to DeepSeek Harness!

We deeply believe in the power of open source communities, and that belief has shaped this project from the very beginning.

DeepSeek Harness is still at an early stage and under active development. We are sorry that we cannot accept external pull requests at the moment. However, contributing code to this repository is far from the only way to help. There are many other ways to get involved:

- Identify and report issues or bugs in GitHub Discussions:
  - Upvote discussions that you would like to bring to the team's attention. We are a very small team and may not be able to reply to every post, but we monitor them and consider them when allocating resources.
- Contribute to the ecosystem:
  - Create a plugin that excites you and share it with others:
    - Associate your GitHub project with the `dsh-plugin` topic to help others discover your plugin.
  - Write blog posts and how-to guides about DeepSeek Harness.
  - Answer questions and help other members of the community.

DeepSeek Harness is designed to be deeply customizable. We do not believe that packages in the official repository are inherently more important than packages created by the community. You may consider this repository an idea, an official showcase, and a source of inspiration, but not a mandate from us.

We have already seen exciting projects emerge from the community, and we hope to see the ecosystem continue to grow in its own directions.

Into the unknown.
