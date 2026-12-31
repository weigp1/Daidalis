module slot(d,length,h) {
  hull() for (side=[-1,1])
    translate([0,side*length/2,0]) cylinder(d=d,h=h,$fn=32);
}
