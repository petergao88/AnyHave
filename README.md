# AnyHave

公开仓库：https://github.com/petergao88/AnyHave

本仓库默认分支仅提供极简骨架，完整实现请通过拉取请求进入，不要直接把进行中的模块合并进 `main`。

履约语义层（GitHub Issue #6）在独立模块与独立特征分支中推进，与平台主数据目录、本机中台演示对象分开。Jena / TDB2 / Fuseki 不得设为 Issue #1 至 #5 的上线前置。

## 独立模块索引

- [`fulfillment-semantic-layer/`](./fulfillment-semantic-layer/README.md)：Issue #6 履约与售后语义层首版骨架、本体/规则/查询源码、本地 Node.js 参考判断引擎与自动化测试。
  - 状态说明：**首版语义层与本地参考实现，非生产看板上线，尚未接入外部店铺/仓库/承运商账号**。
  - 存储与推理选型：**Apache Jena 6.3.0 + TDB2 + Fuseki 6.3.0（项目选定、尚未对活服务实测）**。
