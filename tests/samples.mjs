const title = (i) => i === 0 ? '序章' : i === 13 ? '番外 · 灯塔' : i === 768 ? '第七百六十八章　夜航' : '第 ' + i + ' 章'
export function mockBook(count = 820) {
  const info = {name:'潮汐来信',author:'示例作者'}
  const item = {name:'短篇集',author:'示例作者'}
  const books = [info,item].map((book,n) => {
    const totalChapterNum = n ? 3 : count
    const dir = Array.from({length:totalChapterNum},(_,index)=>({index,title:title(index),isVolume:index===0}))
    const content = (i) => '　　退潮后，码头露出一排褐色的木桩。守灯人沿着栈桥慢慢走向海边。\n\n　　云缝里藏着一弯月亮🌙，远处的渡轮亮起了第一盏灯。\n' +
      '　　' + (i === 768 ? '信封上画着一枚小小的船锚。' : '纸页上写着今天的日期。') +
      '邮戳已经模糊，只有收件人的名字依然清晰。\n\n' +
      Array.from({length:10},(_,j) => '　　' + ['海风拂过书页，灯塔的光束从水面扫过。','他把地图摊在膝头，顺着铅笔线看向小岛的轮廓。','客船在寂静里轻轻摇晃，船尾留下一道银色的波纹。'][j%3]).join('\n')
    const point = (idx) => ({...book,durChapterIndex:idx, durChapterTitle:title(idx),durChapterTime:1700000000000+idx,
      durChapterPos:title(idx).length+1+content(idx).replace(/\n+/g,'\n').indexOf(idx===768?'信封':'纸页')})
    const focus = Math.min(768,totalChapterNum-1)
    const meta = {...point(focus),bookUrl:'local://fixture/' + n,originName:book.name + '.txt',type:256,totalChapterNum}
    return {meta,dir,content,dav:point(Math.min(focus+1,totalChapterNum-1))}
  })
  return books
}
