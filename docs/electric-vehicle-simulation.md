# 电动轿车起步仿真

在「Models → 工作台 → 切换或新建模型」中打开 [Sedan.sysml](../examples/electric-sedan/Sedan.sysml)，切换到「仿真」并选择「查看已记录轨迹」。回放读取同目录的 [Sedan.recorded.json](../examples/electric-sedan/Sedan.recorded.json) 和 [trajectory.csv](../examples/electric-sedan/trajectory.csv)，无需启动求解器。

![60 秒时的回放控制、信号曲线与判据](assets/sedan-timeline.png)

## 检查一次起步

这份记录覆盖 0 到 60 秒，每 0.08 秒输出一次，共 751 行。下表保留模型的原始单位，电池荷电状态 0.8 表示 80%。

| 时刻 | battery · 荷电状态 | inverter · 电功率 (W) | motor · 车速 (m/s) |
| --- | ---: | ---: | ---: |
| 0 s | 0.8 | 4000 | 0 |
| 8 s | 0.798371 | 60000 | 17.7118 |
| 60 s | 0.793447 | 7353.91 | 20.000 |

[动力学模型](../examples/electric-sedan/Sedan.mo) 的功率指令在前 5 秒从 4 kW 增加到 60 kW，20 秒降至 12 kW，35 秒启用速度反馈和限幅制动，目标为 20 m/s。两条求解路径均通过原有 8 项判据。演示项目保留历史工况，其中固定功率控制的末速为 25.709 m/s，超过 23 m/s 上限。详细假设、几何和原始作业见[交付与验证报告](../examples/electric-sedan/电动轿车交付与验证报告.md)。

## 回放与采样

- 从末尾点「播放」会从头开始，播到最后一行自动暂停。可选 0.25× 到 8×。拖动滑块或点左右箭头会暂停，逐帧可区分同一时间戳的多个样本。
- 播放使用实际时间戳，显示当前时刻之前或恰在该时刻的最近样本，不插值。时间缺失、倒退或全部相同时按序号回放，1× 每秒 10 行。
- 曲线保留分桶极值。缺失值显示为「—」，曲线在缺失处断开。最小、最大、终值与变化量取自当前加载的轨迹。展开全部可查看内部变量。
- 作业预览最多 5,000 行，保留首尾和各列全局极值。FMI 导出超过 20,000 行时按序号等距抽样并保留首尾，执行回执记录原行数。对于这种抽样导出，依据 CSV 计算的全程最小值、最大值和均值判据会标为未判定。抽样可能遗漏短暂事件，检查时请区分预览统计、导出文件和原始判据。单独加载的记录 CSV 上限为 20,000 行、40 列。

## 重新运行

配置好 FMI 执行环境后，在「仿真设置」中核对 FMU 路径与分析名 `ElectricSedan::LaunchAnalysis`。开始时间、结束时间、步长和相对容差可单独覆盖，留空沿用模型或 FMU 默认值。覆盖项需在模型中有对应的 `@ToolVariable` 输入。点击「运行 FMI 仿真」会提交新作业。请求步长与实际输出间隔可能不同，例如这份记录请求步长为 0.01 秒。

### 用同一组判据对照两条求解路径

[记录清单](../examples/electric-sedan/Sedan.recorded.json) 中的 `criteria` 保存判据定义，`checks` 保存回放时显示的历史判定。前者取自[原始作业](../examples/electric-sedan/engineering/professional/professional_6ff354f067d04d7ebeb9d88f583ca532/result.json) 的 8 项判据。工作台仅提交变量、指标、比较符、目标值、容差和判据 ID，由服务端根据新作业的数据重新计算。

1. 在隔离的 rootless broker 部署中打开 `Sedan.sysml`，展开「工程判据」检查阈值。运行 FMI 仿真，核对实际输出间隔、覆盖时段和判据表。右侧下载按钮可获取本次作业的原始 CSV。
2. 从「切换或新建模型」打开 `Sedan.mo`。当同目录有同名 SysML 和记录清单时，可勾选「本次运行重新计算以下判据」。Modelica 默认关闭这一选项，以免将其他模型的目标误用于本次实验。
3. 工作台从单个可识别的 Modelica 数值型 `annotation(experiment(...))` 预填参数。核对本例为 0 到 60 秒、6,000 个输出区间、相对容差 1e-6，点击「运行仿真」。事件点会增加实际输出行数。
4. 对照两个作业的 `final-speed-high`。两条轨迹末速都应接近 20 m/s，并满足 23 m/s 上限。验收脚本还检查最后 5 秒的采样是否都在目标值 ±0.01 m/s 内。仿真能执行、数据完整和工程要求满足是三项独立判断。

### 开源实现与验收

本项目固定使用 [OpenSysML](https://github.com/Open-MBEE/OpenSysML) 0.12.1 和 [FMPy](https://github.com/CATIA-Systems/FMPy) 0.3.32。实现核对了安装包中的 `opensysml/fmi_runner.py::run` 和 `fmpy/simulation.py::simulate_fmu`、`simulateCS`。OpenSysML 参考执行器传入 `step_size`。FMPy 在协同仿真中根据 `output_interval` 安排通信点，未显式指定输出间隔时可能自动放大间隔。为保持两次计算一致，工作台记录实测时间戳，并单独校验首尾是否覆盖请求时段。固定通信步长无法落在指定终点时，作业保留轨迹和失败诊断。

[Chromium 验收脚本](../tests/ui-sedan-fmi.mjs) 适用于含浏览器、OpenModelica、SysML FMI 工具和本例兼容 FMU 的隔离测试部署。当前示例 FMU 中的原生二进制为 Linux ARM64。把脚本放在应用容器的 `tests` 目录后运行 `node tests/ui-sedan-fmi.mjs`。脚本会新建托管项目，仅复制输入与记录清单，执行两次求解，核对判据、下载哈希、回放和窄屏布局。首行日志给出容器内临时证据目录。重新创建容器前请保存该目录。
