class MainShell extends StatelessWidget {
  final StatefulNavigationShell shell;
  const MainShell({super.key, required this.shell});
  Widget build(BuildContext context) => Scaffold(body: shell, bottomNavigationBar: NavigationBar(onDestinationSelected: (i) {
    if (i == 2 && !loggedIn) {
      context.go('/start');
      return;
    }
    shell.goBranch(i);
  }));
}
class AdminShell extends StatelessWidget {
  final StatefulNavigationShell shell;
  const AdminShell({super.key, required this.shell});
  Widget build(BuildContext context) => Scaffold(body: shell, bottomNavigationBar: NavigationBar(onDestinationSelected: (index) => shell.goBranch(index)));
}
class StartPage extends StatelessWidget { const StartPage({super.key}); Widget build(BuildContext c) => Container(); }
class FeedPage extends StatelessWidget { const FeedPage({super.key}); Widget build(BuildContext c) => Container(); }
class PostPage extends StatelessWidget {
  final StatefulNavigationShell shell;
  const PostPage({super.key, required this.shell});
  Widget build(BuildContext c) => TextButton(onPressed: () => shell.goBranch(1), child: Text('s'));
}
class SearchPage extends StatelessWidget { const SearchPage({super.key}); Widget build(BuildContext c) => Container(); }
class ProfilePage extends StatelessWidget { const ProfilePage({super.key}); Widget build(BuildContext c) => Container(); }
class InboxPage extends StatelessWidget { const InboxPage({super.key}); Widget build(BuildContext c) => TextButton(onPressed: () => StatefulNavigationShell.of(c).goBranch(1), child: Text('p')); }
class PrefsPage extends StatelessWidget { const PrefsPage({super.key}); Widget build(BuildContext c) => Container(); }
