// Signs out through the account menu, as a user would.
function signOutFromMenu() {
  cy.get('header .q-toolbar .q-item.q-item--clickable').click();
  cy.contains('.q-menu .q-item__section', 'Sign out').click();
}

describe('Login / Logout', () => {
  beforeEach(() => {
    cy.visit('/');
    cy.logout();
  });

  it('can toggle log-in button visibility', () => {
    // Login programmatically.
    cy.login();

    // Login button disappears.
    cy.get('#btn-signin').should('not.exist');
    // There should be 8 preset activities.
    cy.get('.q-item.activity').should('have.length', 8);

    // Logout
    signOutFromMenu();
    cy.get('#btn-signin').should('exist');
  });

  it('can show/hide preset activities.', () => {
    cy.login();

    // There should be 8 preset activities.
    cy.get('.q-item.activity').should('have.length', 8);
    cy.get('.q-item.activity').first().contains('General work');
    cy.get('.q-item.activity').last().contains('House cleaning');

    signOutFromMenu();
    // Preset activities should disappear.
    cy.get('.q-item.activity').should('not.exist');
  });
});
