model Reservoir "Pump shutoff and linear outlet, with a nonzero start time"
  parameter Real residence = 5 "s";
  parameter Real pump = 2 "L/s";
  output Real volume(start=0, fixed=true) "L";
  output Real outflow "L/s";
  output Real inflow "L/s";
equation
  inflow = if time < 15 then pump else 0;
  outflow = volume/residence;
  der(volume) = inflow-outflow;
  annotation(experiment(StartTime=5, StopTime=25, Interval=0.02, Tolerance=1e-8));
end Reservoir;
