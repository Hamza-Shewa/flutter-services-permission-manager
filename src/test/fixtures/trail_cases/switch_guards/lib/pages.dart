class HomePage extends StatefulWidget { const HomePage({super.key}); State<HomePage> createState() => _HomeState(); }
class _HomeState extends State<HomePage> {
  void _a(Kind kind) {
    final _ = switch (kind) { Kind.x => context.go('/a'), Kind.y when vip => context.go('/b'), _ => context.go('/c') };
  }
  void _b(Status s) {
    switch (s) {
      case Status.ok when s.code > 2:
        context.go('/d');
        break;
      case Status.fail:
        if (!mounted) return;
        context.go('/e');
        break;
    }
  }
  void _c(bool a, bool b) {
    if (a || b) {
    } else {
      context.go('/f');
    }
    if (!(a && b)) {} else context.go('/g');
  }
  void _d(Status status) {
    switch (status) {
      case Status.loading:
        break;
      case Status.success:
      default:
        context.go('/h');
    }
  }
  Widget build(BuildContext context) => Container();
}
class APage extends StatelessWidget { const APage({super.key}); Widget build(BuildContext c) => Container(); }
