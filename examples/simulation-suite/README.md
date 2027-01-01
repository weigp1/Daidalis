# 多领域仿真与验收

把模型和同名的 `.simulation.json` 一起放进项目目录，在「Models → 工作台」中打开模型，展开「工程判据」核对目标值并运行。Modelica 的时间设置来自模型内的实验注解，ngspice 的瞬态设置来自网表。无需预先生成轨迹。点击结果中的 CSV 下载按钮可以取得完整输出。

| 模型 | 参考解与观察点 | 逐点绝对误差上限 |
| --- | --- | ---: |
| [冷却](Cooling.mo) | 温度为 293.15 + 60 exp(−t/10)，50 s 时应低于 294 K | 0.001 K |
| [阻尼振子](Oscillator.mo) | 位移为 exp(−0.2t) [cos(ωt) + (0.2/ω) sin(ωt)]，ω = √3.96，机械能随时间衰减 | 0.00001 m |
| [水箱](Reservoir.mo) | 从 5 s 开始，容积为 10 [1 − exp(−(t−5)/5)]，15 s 关泵后以 5 s 时间常数衰减 | 0.001 L |
| [RC 充电](Charge.cir) | 输出电压为 1 − exp(−t/0.001)，在 5 ms 时约为 0.993262 V | 0.0001 V |

负例可通过修改冷却模型的运行参数复现。将 conductance 从 10 改成 5 W/K，时间常数变为 20 s。求解应成功，终温约为 298.075 K，只有 cooling-target 应显示未通过。

## 接入其他模型

以 [Cooling.simulation.json](Cooling.simulation.json) 为模板。文件名去掉模型扩展名后加 `.simulation.json`，同目录同名模型共享定义。schema 为 `daidalis-simulation-v1`。可选的 units 用输出列名映射显示单位，不换算数值。criteria 提供 1 到 100 条规则，每条包含唯一 id、输出列名 variable、指标 metric、比较符 operator、数值 expected 和可选的非负 tolerance。支持 initial、final、min、max、mean 和 <、<=、==、>=、>。提交时只发送规则，服务端对新数据求值。单独的仿真配置优先于历史记录中的规则。

默认按时间戳播放。时长小于 1 秒或超过 600 秒时默认选择「全程 10 s」，可切回指定倍速。拖动滑块、暂停或逐帧查看不会改变求解步长。

## 浏览器验收

在已配置隔离执行器、OpenModelica、ngspice、Playwright 和 Chromium 的测试部署中，将本目录和 tests 按仓库相对位置挂载到应用容器，运行 `node tests/ui-simulation-suite.mjs`。可用 DAIDALIS_ACCEPTANCE_URL 指定测试实例，用 DAIDALIS_CHROME_PATH 指定浏览器。脚本新建并保留一个托管项目，通过界面提交五次作业，核对判据、单位、下载哈希、逐点误差和毫秒回放。日志首行给出容器内的证据目录。另见 [SysML FMI 与 Modelica 双路径验证](../../docs/electric-vehicle-simulation.md)。
