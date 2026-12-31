// Slotted mounting plate with a removable raised boss
width = 80;
height = 44;
thickness = 5;
boss = true;
$fn = 64;
use <lib/slots.scad>
difference() {
  union() {
    color("#397b92") linear_extrude(thickness)
      offset(r=5) square([width-10,height-10],center=true);
    if (boss) color("#da8545")
      translate([0,0,thickness-0.1]) cylinder(h=12.1,r=14);
  }
  translate([0,0,-1]) cylinder(h=thickness+15,r=8);
  for (s=[-1,1]) translate([s*(width/2-10),0,-1])
    slot(6,height-20,thickness+2);
}
