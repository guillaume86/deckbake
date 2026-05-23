@landing-page
Feature: nginx landing page

  Scenario: the static landing page renders
    Given I open the landing page
    Then I see "Hello from multi-recipe"
