describe('Timer', () => {
  beforeEach(() => {
    cy.visit('/');
    cy.logout();
    // Drop a session left behind by an earlier (failed) test.
    cy.env(['TEST_UID']).then(({ TEST_UID }) => {
      cy.callFirestore('delete', `ongoings/${TEST_UID}`);
    });
    cy.login();
  });

  it('records an activity with a break, then edits and deletes the record', () => {
    const memo = `E2E memo ${Date.now()}`;

    // Start.
    cy.contains('.q-item.activity', 'General learning')
      .contains('button', 'play_arrow')
      .click();
    cy.get('.ongoing-record').within(() => {
      cy.contains('.text-h6', 'General learning');
      cy.get('textarea').type(memo);

      // Pause and resume.
      cy.contains('button', 'pause').click();
      cy.contains('button', 'play_arrow').click();
      cy.contains('button', 'pause');

      // Finish.
      cy.contains('button', 'stop').click();
    });
    cy.get('.ongoing-record').should('not.exist');

    // The record is listed in the history of this week.
    cy.contains('header .q-tab', 'History').click();
    cy.contains('.q-item', memo).within(() => {
      cy.contains('Learning');
      cy.contains('General learning');
    });

    // Edit the memo.
    cy.contains('.q-item', memo).contains('button', 'edit').click();
    cy.get('.q-dialog').within(() => {
      cy.get('textarea').type(' (edited)');
      cy.contains('button', 'Save').click();
    });
    cy.get('.q-dialog').should('not.exist');
    cy.contains('.q-item', `${memo} (edited)`);

    // Delete it.
    cy.contains('.q-item', memo).contains('button', 'delete').click();
    cy.contains(memo).should('not.exist');
  });

  it('discards an ongoing record', () => {
    cy.contains('.q-item.activity', 'Walking')
      .contains('button', 'play_arrow')
      .click();
    cy.get('.ongoing-record').within(() => {
      cy.contains('.text-h6', 'Walking');
      cy.contains('button', 'delete').click();
    });
    cy.get('.ongoing-record').should('not.exist');

    // Nothing is recorded.
    cy.contains('.q-item.activity', 'Walking')
      .find('.records-num')
      .should('have.text', ' 0 ');
  });
});
