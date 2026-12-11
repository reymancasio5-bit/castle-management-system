export const portfolioProfile = {
  name: "Kenneth Villar", handle: "@brewedops", visits: "15,944", year: 2026,
  bio: "I build automations, websites and AI tools that help teams get everyday work done. BrewedOps is my collection of shipped projects and the build notes behind them.",
};

export const featuredProjects = [
  {id: "p1", title: "Automations", description: "Real screens from the GoHighLevel workflows I build.", kind: "automation"},
  {id: "p2", title: "The build plan", description: "A real automation plan, before a workflow is clicked together.", kind: "plan"},
  {id: "p3", title: "Funnels and sites", description: "Complete funnel builds and websites. Spin the reel.", kind: "funnels"},
  {id: "p4", title: "AI agents and RAG chatbots", description: "Retrieval chatbots and task agents wired to real data.", kind: "agents"},
  {id: "p5", title: "Apps and extensions", description: "Desktop and mobile apps, plus the Chrome tools I ship alongside them.", kind: "apps"},
] as const;

export const buildNotes = [
  {eyebrow:"GoHighLevel build", title:"Support Ticket System", description:"A full support desk inside GoHighLevel.", projectId:"p1", intro:"The support desk keeps each request, customer conversation and follow-up in one pipeline.", steps:[
    ["Intake","A support form captures the customer, category and request. The workflow creates a ticket and sends a receipt."],
    ["Routing","A category and priority determine the responsible queue. A team member takes ownership and receives the ticket context."],
    ["Resolution","A reply updates the ticket. Closing the issue sends a resolution note and records the outcome."],
  ]},
  {eyebrow:"How I build with AI", title:"The Agentic Workflow", description:"The tools, the rules, and the review loop.",projectId:"p4",intro:"The assistant retrieves project context and proposes the next action for a team member to review.",steps:[
    ["Gather context","Retrieve the tasks, owner and project notes relevant to the request."],
    ["Preview the action","Show the intended assignee, deadline and individual steps before anything changes."],
    ["Apply and verify","Confirm the preview, update the work item and check the shared activity history."],
  ]},
  {eyebrow:"How I ship, end to end", title:"The End-to-End Build", description:"Every trigger, node and handoff.",projectId:"p2",intro:"A build starts with the event that triggers it and ends with a result the team can verify.",steps:[
    ["Map the handoffs","Name the trigger, data inputs, owner and expected output."],
    ["Build the smallest path","Connect one intake to one result, then add the branches and exception handling."],
    ["Walk through delivery","Review a test record at each step, document the result and share the operating notes."],
  ]},
  {eyebrow:"How I build workflows",title:"The KAPE Workflow",description:"Five gated phases from brief to delivery.",projectId:"p3",intro:"This build follows five checkpoints so the brief, prototype and delivered experience stay aligned.",steps:[
    ["Discover and define","Collect the request, agree on the outcome and write the acceptance criteria."],
    ["Prototype and build","Test the first interaction, review it with the team, then complete the implementation."],
    ["Verify and hand off","Check the finished flow against the criteria and prepare the ongoing support notes."],
  ]},
] as const;

export const previewWorkflows = ["Intake | Ticket Routing", "Welcome | New Lead", "Support | Stage 2", "Support | In Progress", "Support | Escalated", "Support | Resolved", "Support | New Follow Up", "Support | Close Ticket"];
export const profileNavContent = {
  tools: { title:"Kape Tools", detail:"Open the workspace tools behind these builds." },
  testimonials: { title:"Testimonials", detail:"Project feedback appears here when a testimonial is published." },
  services: { title:"Services", detail:"Explore the builds for each service." },
  about: { title:"About Kenneth", detail:portfolioProfile.bio },
  resources: { title:"Free resources / Courses", detail:"Read the build notes and follow the project walkthroughs." },
  home: { title:"BrewedOps", detail:"Kenneth’s home for shipped projects, build notes and tools." },
} as const;
