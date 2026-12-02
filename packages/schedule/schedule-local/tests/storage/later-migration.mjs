export default {
  owner: 'fixture.schedule.guards',
  id: 'fixture-schedule-guards-2',
  up(port) {
    port.execute(
      'CREATE INDEX fixture_schedule_quota_bucket ON fixture_schedule_quota (bucket)',
      [],
    )
  },
  verify(port) {
    port.execute('SELECT bucket FROM fixture_schedule_quota LIMIT 0', [])
    return { kind: 'verified' }
  },
}
