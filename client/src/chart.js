// Вид сверху. Контур корпуса и надстройки заданы в координатах чертежа.
export function drawChart(canvas) {
  const w = 560, h = 235
  canvas.width = w * 2
  canvas.height = h * 2
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.scale(2, 2)
  ctx.strokeStyle = '#d6e5ff'
  ctx.lineWidth = 1.4
  ctx.save()
  ctx.translate(280, 114)
  ctx.rotate(-0.15)
  function outline(path, fill) {
    const shape = new Path2D(path)
    if (fill) { ctx.fillStyle = fill; ctx.fill(shape) }
    ctx.stroke(shape)
  }
  outline('M-196,-13 Q-192,-23 -146,-26 L57,-27 Q132,-25 207,0 Q132,25 57,27 L-146,26 Q-192,23 -196,13 Z', '#496fc1')
  outline('M-185,-11 Q-181,-19 -145,-20 L55,-21 Q122,-20 180,0 Q122,20 55,21 L-145,20 Q-181,19 -185,11 Z')
  outline('M-85,-13 L-53,-17 L36,-17 L69,-10 L69,10 L36,17 L-53,17 L-85,13 Z', '#234da6')
  for (const x of [-145, -105, 91, 128]) {
    const dir = x > 0 ? 1 : -1
    ctx.save()
    ctx.translate(x, 0)
    ctx.scale(dir, 1)
    outline('M-9,-8 L4,-10 L11,-6 L11,6 L4,10 L-9,8 Z', '#769be3')
    for (const y of [-3, 0, 3]) ctx.strokeRect(11, y, 18, 0.6)
    ctx.restore()
  }
  for (const x of [-43, -15, 13]) {
    ctx.strokeRect(x - 9, -9, 18, 18)
    ctx.beginPath(); ctx.ellipse(x, 0, 5, 7, 0, 0, 2 * Math.PI); ctx.stroke()
  }
  ctx.strokeRect(32, -12, 14, 24)
  ctx.restore()
  ctx.lineWidth = 0.8
  ctx.setLineDash([4, 5])
  outline('M73,172 L73,181 M483,101 L483,181')
  ctx.setLineDash([])
  outline('M73,183 L483,183 M73,178 L73,188 M483,178 L483,188')
  ctx.textAlign = 'center'
  ctx.fillStyle = '#eff4ff'
  ctx.font = '500 16px "Helvetica Neue", Helvetica, Arial, sans-serif'
  ctx.fillText('4 палубы', 278, 206)
}
