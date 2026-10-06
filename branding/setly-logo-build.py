import sys
W,H=426,434
rot=lambda p:(W-p[0],H-p[1])
up=[(0,66),(66,0),(360,0),(426,66),(426,139),(371,139),(334,101),(123,101),(107,116),(107,149),(123,164),(336,164),(426,255)]
cyc=up+[rot(p) for p in up]
band=[(168,164),(336,164),(258,270),(90,270)]
n=5; g=11.7; w=19.5; p=w+g
gaps=[[(168+i*p,164),(168+i*p+g,164),(168+i*p+g-78,270),(168+i*p-78,270)] for i in range(n+1)]
def poly(ps,fill): return f'<polygon fill="{fill}" points="{" ".join(f"{x:.1f},{y:.1f}" for x,y in ps)}"/>'
def svg(knurl, bg='#171819', fg='#F7F7F6', scale=0.62):
    k=1024*scale/H; tx=(1024-W*k)/2; ty=(1024-H*k)/2
    body=[poly(cyc,fg)]
    if knurl!=fg: body.append(poly(band,knurl))
    body+=[poly(gp,bg) for gp in gaps]
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024"><rect width="1024" height="1024" fill="{bg}"/><g transform="translate({tx:.2f} {ty:.2f}) scale({k:.4f})">{"".join(body)}</g></svg>'
open('v-white.svg','w').write(svg('#F7F7F6'))
open('v-red.svg','w').write(svg('#D92827'))
open('v-onred.svg','w').write(svg('#171819', bg='#D92827'))

if __name__ == '__main__' and len(sys.argv) > 1:
    for name, scale in [('full', 0.62), ('small', 0.70), ('mask', 0.52), ('avatar', 0.54)]:
        open(f'out-{name}.svg', 'w').write(svg('#D92827', scale=scale))
