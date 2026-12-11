# 贡献

[English](CONTRIBUTING.md) | 中文

<a id="meridian"></a>

## 参与 Meridian 开发

`onlyLT/deepseek-harness` 接受 Meridian 的外部 PR，稳定分支为 `meridian-v3`。

1. 动手前先检查当前分支和工作目录。每个可以单独验收的功能从最新的 `origin/meridian-v3` 开独立分支。接手已有功能时沿用它的分支。当前目录有其他工作时，保留原状，另建 Git 工作树。
2. 使用独立的 `DSH_HOME` 和虚构资料，在本地启动[构建好的 Meridian](packages/bundle/meridian-app/README.zh.md#use-this-package)。记录本地试用地址、提交号和操作步骤。需要修改就在原分支继续，并重新试用受影响的部分。
3. 相关检查通过、维护者明确接受试用的版本后再合并。分支设置允许时，维护者可以将自己开发的改动在本地合入 `meridian-v3` 后推送。外部贡献者向 `meridian-v3` 提 PR，并附上试用的提交号和操作步骤。维护者决定放弃时，关闭已打开的 PR。
4. 维护者明确要求升级现场时，给已验收的提交打标签，按[离线升级指南](docs/user/guide/meridian-upgrades.zh.md)制作并交付签名 `.mup` 包。

## 参与上游 DeepSeek Harness 项目

感谢你愿意为 DeepSeek Harness 作出贡献！

我们深信开源社区的力量，这份信念从项目最初就塑造着 DeepSeek Harness。

DeepSeek Harness 仍处于早期阶段，并在积极开发中。很抱歉，我们目前无法接受外部 PR（Pull Request）。不过，贡献代码远非帮助本仓库建设的唯一途径。你还可以通过许多其他方式参与进来：

- 在 GitHub Discussions 中发现并报告问题或 bug：
  - 为你希望引起团队关注的讨论投票。我们的团队规模很小，可能无法回复每个帖子，但我们会持续关注，并在分配资源时将这些讨论纳入考虑。
- 为生态系统作出贡献：
  - 创建令你感兴趣的插件，并分享给其他人：
    - 为你的 GitHub 项目添加 `dsh-plugin` 话题，让其他人更容易找到你的插件。
  - 撰写有关 DeepSeek Harness 的博客文章和操作指南。
  - 回答问题并帮助其他社区成员。

DeepSeek Harness 的设计支持深度定制。我们并不认为官方仓库中的包天然就比社区开发的包更重要。你可以将本仓库看作一种理念、一份官方示例以及一处灵感来源，而不是我们要求社区遵循的方向。

我们已经看到社区中涌现出令人期待的项目，也希望生态系统继续沿着自己的方向发展。

探索未至之境。
