// Revolved belt pulley, radial section in the XZ plane
radius = 24;
bore = 6;
rim = 3;
$fn = 96;
color("#c38239")
rotate_extrude()
polygon([[bore,0],[radius,0],[radius,3],[radius-rim,6],
         [radius-rim,12],[radius,15],[radius,18],[bore,18]]);
