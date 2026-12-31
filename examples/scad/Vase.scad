// A twisted hollow extrusion with a closed base
radius = 25;
wall = 2;
height = 72;
twist = 75;
sides = 7;
color("#49796b") {
  linear_extrude(height=height,twist=twist,slices=100)
    difference() {
      circle(r=radius,$fn=sides);
      circle(r=radius-wall,$fn=sides);
    }
  linear_extrude(height=wall,twist=twist*wall/height,slices=3)
    circle(r=radius-wall/2,$fn=sides);
}
