# Builds shots/overview-D-Slate.png and shots/compare-current-vs-D.png from the screenshots. Mockup-only helper.
from PIL import Image, ImageDraw, ImageFont
import json
r='shots/'; op=lambda n: Image.open(r+n)
F=ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',22)
names=[('home-new','Home · new user'),('home-returning','Home · returning user'),('rankings','Player Rankings'),('players','My Players')]
json.dump({n:op(f'd-{n}-d.png').height for n,_ in names},open('heights-d.json','w'))
W=620; pad=24; cols=[]
for n,lab in names:
    im=op(f'd-{n}-d.png'); im=im.crop((0,0,1280,min(1150,im.height))); cols.append((lab,im.resize((W,int(im.height*W/1280)))))
dh=max(c[1].height for c in cols); PW=300; phones=[]
for tag in ('m390','m360'):
    for n,lab in names:
        im=op(f'd-{n}-{tag}.png'); phones.append((f'{lab} · {tag[1:]}px',im.resize((PW,int(im.height*PW/im.width)))))
ph=max(p[1].height for p in phones)
S=Image.new('RGB',(4*W+5*pad,pad*6+dh+2*ph+200),'#dcdfe5'); d=ImageDraw.Draw(S); y=pad
for i,(lab,im) in enumerate(cols): d.text((pad+i*(W+pad),y),lab,fill='#121826',font=F); S.paste(im,(pad+i*(W+pad),y+32))
y+=32+dh+pad
for row in range(2):
    for i in range(4):
        lab,im=phones[row*4+i]; x=pad+i*(W+pad)+(W-PW)//2; d.text((x,y),lab,fill='#121826',font=F); S.paste(im,(x,y+30))
    y+=30+ph+pad
S.crop((0,0,S.width,y)).save(r+'overview-D-Slate.png')
# comparison
f2=ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',20)
dw=760; a=op('current-home-new-d.png').crop((0,0,1280,900)); b=op('d-home-new-d.png').crop((0,0,1280,900))
a=a.resize((dw,int(900*dw/1280))); b=b.resize((dw,int(900*dw/1280)))
pw=390; Hh=40+a.height+24+30+844+pad
Cm=Image.new('RGB',(4*pw+5*pad,Hh),'#dcdfe5'); dd=ImageDraw.Draw(Cm)
dd.text((pad,10),'Current app · Home (new user), 1280px',fill='#121826',font=f2); dd.text((pad*2+dw,10),'Direction D · Home (new user), 1280px',fill='#121826',font=f2)
Cm.paste(a,(pad,40)); Cm.paste(b,(pad*2+dw,40)); y=40+a.height+24; x=pad
for lab,c,n in (('Rankings','current-rankings-m.png','d-rankings-m390.png'),('My Players','current-players-m.png','d-players-m390.png')):
    A=op(c).crop((0,0,390,844)); B=op(n); B=B.resize((390,int(B.height*390/B.width))).crop((0,0,390,844))
    dd.text((x,y),'Current · '+lab+' · 390px',fill='#121826',font=f2); Cm.paste(A,(x,y+30)); x+=pw+pad
    dd.text((x,y),'D · '+lab+' · 390px',fill='#121826',font=f2); Cm.paste(B,(x,y+30)); x+=pw+pad
Cm.save(r+'compare-current-vs-D.png'); print(S.size,Cm.size)
