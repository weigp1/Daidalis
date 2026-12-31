model Sedan "Concept sedan; flat road; SI dynamics; names map to SysML parts"
  output Real battery(start=0.8, fixed=true) "State of charge fraction";
  output Real inverter "Inverter electrical output W";
  output Real motor(start=0, fixed=true) "Vehicle speed m/s";
  parameter Real cruiseSpeed(min=1)=20 "Cruise reference m/s";
  parameter Real responseTime(min=0.1)=0.8 "Velocity error decay time s";
  parameter Real maxBrakeForce(min=0)=1800 "Dissipative brake limit N";
protected
  constant Real mass=1800;
  constant Real capacity=216000000 "60 kWh in J";
  constant Real etaInverter=0.96;
  constant Real etaMotor=0.92;
  constant Real rolling=176.58 "m*g*Crr, Crr=0.01";
  constant Real drag=0.40425 "0.5*rho*Cd*A";
  Real command;
  Real cruiseForce "Road load feedforward plus speed feedback N";
  Real brakeForce "Friction brake, no regeneration N";
  Real wheelForce;
  Real resistance;
equation
  cruiseForce = resistance + mass*(cruiseSpeed-motor)/responseTime;
  brakeForce = if time < 35 then 0 else min(maxBrakeForce, max(0, -cruiseForce));
  command = if time < 5 then 4000 + 11200*time
    elseif time < 20 then 60000
    elseif time < 35 then 12000
    else min(60000, max(0, cruiseForce)*max(motor, 1)/etaMotor);
  inverter = command;
  der(battery) = -inverter/(etaInverter*capacity);
  wheelForce = min(4500, etaMotor*inverter/max(motor, 1));
  resistance = rolling*min(1, max(0, motor)/0.5) + drag*motor^2;
  der(motor) = (wheelForce-brakeForce-resistance)/mass;
  annotation(experiment(StartTime=0, StopTime=60, Interval=0.01, Tolerance=1e-6));
end Sedan;
