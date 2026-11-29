describe('Activities', () => {
  beforeEach(() => {
    cy.visit('/');
    cy.logout();
    cy.login();
  });

  it('adds and deletes a category and an activity', () => {
    const category = `E2E category ${Date.now()}`;
    const activity = `E2E activity ${Date.now()}`;

    cy.contains('header .q-tab', 'Activities').click();

    // Add a category.
    cy.contains('button', 'Add category').click();
    cy.get('.q-dialog').within(() => {
      cy.contains('Create category');
      cy.contains('.q-field', 'Category name').find('input').type(category);
      cy.contains('button', /^Add$/).click();
    });
    cy.get('.q-dialog').should('not.exist');

    // Add an activity to it.
    cy.contains('.category-tab', category).click();
    cy.url().should('include', '/activities/c/');
    cy.contains('button', 'Add activity').click();
    cy.get('.q-dialog').within(() => {
      cy.contains('Create activity');
      // The category of the current tab is preselected.
      cy.contains(category);
      cy.contains('.q-field', 'Activity name').find('input').type(activity);
      cy.contains('button', /^Add$/).click();
    });
    cy.get('.q-dialog').should('not.exist');
    cy.contains('.q-item.activity', activity).contains(category);

    // It is also listed in the home page.
    cy.contains('header .q-tab', 'Home').click();
    cy.contains('.q-item.activity', activity);

    // Delete the activity.
    cy.contains('header .q-tab', 'Activities').click();
    cy.contains('.q-item.activity', activity)
      .contains('button', 'more_vert')
      .click();
    cy.contains('.q-menu .q-item', 'Delete').click();
    cy.contains('.q-item.activity', activity).should('not.exist');

    // Delete the category.
    cy.contains('.category-tab', category).click();
    cy.contains('.text-h6', category)
      .parent()
      .contains('button', 'edit')
      .click();
    cy.get('.q-dialog').within(() => {
      cy.contains('Edit category');
      cy.contains('button', 'delete').click();
    });
    cy.contains('.category-tab', category).should('not.exist');
    cy.url().should('match', /\/activities$/);
  });
});
