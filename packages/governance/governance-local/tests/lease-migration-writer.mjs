const lease = (id, definition, operation) =>
  `INSERT INTO gc_contribution VALUES ('scope','${id}','contributor','generation','epoch','registrar','${definition}','active','${operation}')`

/** `seed` writes what an earlier build left; `probe` tries a second lease of the same operation. */
export default {
  participant: 'governance.activation',
  protocol: 'fixture-governance-leases/1',
  execute(facts, port) {
    const run = sql => port.execute(sql, [])
    if (facts.step === 'seed') {
      run(
        "INSERT INTO gc_scope VALUES ('scope','tenant-a','deployment','service','tenant','tenant-a','epoch','open',0,0,'empty',NULL)",
      )
      run(
        "INSERT INTO gc_definition VALUES ('first','owner','definition','1','digest','origin','{}',2)",
      )
      run(
        "INSERT INTO gc_definition VALUES ('second','owner','definition','2','digest','origin','{}',2)",
      )
      run(lease('left', 'first', 'operation'))
      run("INSERT INTO gc_member VALUES ('scope','left','first','epoch')")
      run("INSERT INTO gc_member_target VALUES ('scope','left','first','epoch','target','{}')")
    }
    if (facts.step === 'probe') run(lease('right', facts.definition, 'operation'))
    const rows = table =>
      run(`SELECT registration_id FROM ${table} ORDER BY registration_id`).rows.flat()
    return {
      kind: 'participated',
      response: {
        leases: rows('gc_contribution'),
        members: rows('gc_member'),
        targets: rows('gc_member_target'),
      },
    }
  },
}
