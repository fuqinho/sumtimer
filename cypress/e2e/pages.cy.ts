describe('Pages', () => {
  beforeEach(() => {
    cy.visit('/');
    cy.logout();
    cy.login();
  });

  it('shows which build is running', () => {
    cy.get('meta[name="build"]')
      .should('have.attr', 'content')
      .and('match', /^\w+ \d{4}-\d{2}-\d{2}T/);
    cy.get('.build-info').should('contain', 'v');
  });

  it('shows the history page', () => {
    cy.contains('header .q-tab', 'History').click();
    cy.url().should('include', '/history');
    cy.get('.date-range').should('be.visible');
  });

  it('shows the reports page', () => {
    cy.contains('header .q-tab', 'Reports').click();
    cy.url().should('include', '/reports');
    cy.contains('Monthly Report');
    cy.get('.date-range').should('be.visible');
  });

  it('shows the settings page', () => {
    cy.contains('header .q-tab', 'Settings').click();
    cy.url().should('include', '/settings');
    cy.contains('Preferences');
    cy.contains('Focus mode');
    cy.contains('Export / Import');
    cy.contains('Delete account');
  });
});
