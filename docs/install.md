# 安装 DSH Workflow

[English](install_EN.md) · [返回首页](../README.md)

需要 DSH **0.3.0-rc.1** 和 Node.js **24.22.3 (24.x) / ≥26.13.1**。

## 在 DSH 里安装

打开 **插件 → ＋ 添加插件**，粘贴：

```text
https://github.com/gulagala001/dsh-workflow/releases/download/v0.1.16-dsh.0.3.0-rc.1/dsh-workflow-plus-0.1.16-dsh.0.3.0-rc.1.tgz
```

等手头的任务跑完，按提示启用或重启 DSH。校验文件：[SHA256SUMS](https://github.com/gulagala001/dsh-workflow/releases/download/v0.1.16-dsh.0.3.0-rc.1/SHA256SUMS)。

## 用命令行安装

用同一个 DSH 自带的命令行，把 `web` 换成你的 profile（桌面版是 `desktop`）：

```bash
dsh plugin --profile web add "https://github.com/gulagala001/dsh-workflow/releases/download/v0.1.16-dsh.0.3.0-rc.1/dsh-workflow-plus-0.1.16-dsh.0.3.0-rc.1.tgz"
```

## 升级和回退

先备份 profile 和 `DSH_HOME/dsh-workflow/`，再用新版安装包覆盖安装，DSH 本身不用动。升级失败时原有数据不受影响，把第一条报错发到 [Issues](https://github.com/gulagala001/dsh-workflow/issues)。

想回到旧版，就装回之前的安装包。回退只换代码，新版写入的数据不会自动撤销。

## 卸载

在插件页移除，或运行：

```bash
dsh plugin --profile web remove dsh-workflow-plus
```

然后重启 DSH。已保存的脚本（`.omd/workflows/`）、worktree（`.omd/worktrees/`）、运行记录和预算（`DSH_HOME/dsh-workflow/`）都会留着，不需要可以手动删除。
