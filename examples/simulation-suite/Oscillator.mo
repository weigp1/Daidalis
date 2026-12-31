model Oscillator "Unforced spring and viscous damper"
  parameter Real mass = 1 "kg";
  parameter Real stiffness = 4 "N/m";
  parameter Real damping = 0.4 "N.s/m";
  output Real position(start=1,fixed=true) "m";
  output Real velocity(start=0,fixed=true) "m/s";
  output Real energy "J";
equation
  der(position) = velocity;
  mass*der(velocity) = -stiffness*position - damping*velocity;
  energy = 0.5*(stiffness*position^2 + mass*velocity^2);
  annotation(experiment(StartTime=0, StopTime=12, Interval=0.01, Tolerance=1e-9));
end Oscillator;
