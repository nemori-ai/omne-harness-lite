export const face = ({ React }) => ({
  title: '番茄钟',
  width: 220,
  height: 150,
  edge: 'right',
  render: () => React.createElement('p', { 'data-desk-clock': 'face' }, '25:00'),
})

export const broken = () => ({
  title: '坏的钟',
  width: 200,
  height: 130,
  edge: 'left',
  render: () => {
    throw new Error('drawn wrong on purpose')
  },
})

export const tray = () => ({
  watch: tell => {
    tell('专注 25:00')
    return () => undefined
  },
})

export const chip = ({ React }) => ({
  id: 'desk-clock',
  order: 60,
  render: ({ grip }) => React.createElement('div', { ...grip, 'data-desk-clock': 'chip' }, '时钟'),
})
