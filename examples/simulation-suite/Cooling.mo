model Cooling "Lumped heat transfer to a constant temperature bath"
  parameter Real ambient = 293.15 "K";
  parameter Real conductance = 10 "W/K";
  parameter Real capacity = 100 "J/K";
  output Real temperature(start=353.15, fixed=true) "K";
  output Real heatFlow "W";
equation
  heatFlow = conductance*(temperature-ambient);
  capacity*der(temperature) = -heatFlow;
  annotation(experiment(StartTime=0, StopTime=50, Interval=0.1, Tolerance=1e-8));
end Cooling;
